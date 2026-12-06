// ============ GLOBAL DURUM ============
let db, doc, setDoc, getDoc, collection, getDocs;

let personeller = [];
let izinler = [];
let vardiyaHafizasi = [];
let kurallar = [];
let marketPersoneller = [];

let duzenlemeModu = false;
let vardiyalarGuncel = [];
let aktifDropdown = null;
let sonBaslangic = null;
let sonGunSayisi = null;
let originalVardiyalar = null;
let benzinTaslak = false;

let marketVardiyalarGuncel = [];
let marketDuzenlemeModu = false;
let marketDuzenlemeOncesi = null;
let marketSonBaslangic = null;
let marketSonHafta = null;
let marketTaslak = false;
let marketOncekiTaslak = false;
let oncekiDonemSiniri = null;

const GUN_ADLARI = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const saatler = {
    gece: "00:00-08:00",
    araSabah: "07:00-15:00",
    sabah: "08:00-16:00",
    araAksam: "15:00-23:00",
    aksam: "16:00-00:00"
};
const vardiyaTipleri = ['gece', 'araSabah', 'sabah', 'araAksam', 'aksam'];
const KAPASITE = { gece: 2, araSabah: 1, sabah: 3, araAksam: 1, aksam: 3 };
const MAX_KADIN = 2;
const MAX_KADIN_AKSAM = 1;

// Vardiyalar saat aralığı olarak tanımlıdır: [başlangıç, bitiş] (gün içi saat, 24 = gece yarısı)
const VARDIYA_SAATLERI = {
    gece: [0, 8], araSabah: [7, 15], sabah: [8, 16], araAksam: [15, 23], aksam: [16, 24],
    gece8: [0, 8], sabah8: [8, 16], aksam8: [16, 24],
    gece12: [0, 12], gunduz12: [12, 24]
};
const MIN_DINLENME_SAATI = 8;
const REFERANS_SAAT = 8;

const defaultPersoneller = [
    { isim: "GARİP", cinsiyet: "E", yetkinlik: "hepsi" },
    { isim: "SİNAN", cinsiyet: "E", yetkinlik: "hepsi" },
    { isim: "SABRİ", cinsiyet: "E", yetkinlik: "hepsi" },
    { isim: "ALİ", cinsiyet: "E", yetkinlik: "hepsi" },
    { isim: "OKAN", cinsiyet: "E", yetkinlik: "hepsi" },
    { isim: "GÜLCAN", cinsiyet: "K", yetkinlik: "hepsi" },
    { isim: "ÖZLEM", cinsiyet: "K", yetkinlik: "hepsi" },
    { isim: "NESİBE", cinsiyet: "K", yetkinlik: "hepsi" }
];

// ============ YARDIMCILAR ============
const $ = (id) => document.getElementById(id);

function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// "YYYY-MM-DD" metnini yerel saatte gün başlangıcı olarak çözer (UTC kaymasını önler)
function tarihCoz(str) {
    if (!str) return null;
    const [y, m, d] = str.split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
}

function tarihAnahtar(d) {
    const t = new Date(d);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

function bugun() {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth(), t.getDate());
}

function gunEkle(tarih, n) {
    return new Date(tarih.getFullYear(), tarih.getMonth(), tarih.getDate() + n);
}

function tarihEtiketi(tarih) {
    const t = new Date(tarih);
    return `${t.getDate()} ${t.toLocaleString('tr', { month: 'long' })} ${GUN_ADLARI[t.getDay()]}`;
}

function mesajGoster(id, tip, metin) {
    const el = $(id);
    if (el) el.innerHTML = `<div class="${tip}">${esc(metin)}</div>`;
}

function kopya(obj) { return JSON.parse(JSON.stringify(obj)); }

function getKadinlar() { return personeller.filter(p => p.cinsiyet === "K").map(p => p.isim); }

function personelBul(isim) { return personeller.find(p => p.isim === isim); }

function personelAktifMi(personel) { return personel?.aktif !== false; }

function personelJokerMi(personel) {
    return personel?.joker === true || personel?.marketGorevli === true;
}

// ============ KURAL KONTROLLERİ (Benzinlik) ============
function izinKontrol(isim, tarih) {
    const t = tarihAnahtar(tarih);
    return izinler.some(iz => iz.personel === isim && t >= iz.baslangic && t <= iz.bitis);
}

function kuralKontrol(isim, vardiyaTipi, tarih) {
    const gun = tarih.getDay();
    const anaVardiya = vardiyaTipi === 'araSabah' ? 'sabah' : vardiyaTipi === 'araAksam' ? 'aksam' : vardiyaTipi;
    for (const k of kurallar) {
        if (k.tip === "personel" && k.personel !== isim) continue;
        if (k.kural === "sadece_sabah" && anaVardiya !== "sabah") return false;
        if (k.kural === "sadece_aksam" && anaVardiya !== "aksam") return false;
        if (k.kural === "sadece_gece" && anaVardiya !== "gece") return false;
        if (k.kural === "gece_yasak" && anaVardiya === "gece") return false;
        if (k.kural === "haftasonu_gece_yasak" && anaVardiya === "gece" && (gun === 0 || gun === 6)) return false;
        if (k.kural === "pazartesi_izin" && gun === 1) return false;
    }
    return true;
}

function yetkinlikKontrol(isim, vardiya) {
    const p = personelBul(isim);
    if (!p) return false;
    if (vardiya.startsWith('ara') && p.cinsiyet !== "K") return false;
    if (vardiya === "gece" && p.cinsiyet === "K") return false;
    const anaVardiya = vardiya === 'araSabah' ? 'sabah' : vardiya === 'araAksam' ? 'aksam' : vardiya;
    switch (p.yetkinlik) {
        case "hepsi": return true;
        case "sabah_aksam": return anaVardiya === "sabah" || anaVardiya === "aksam";
        case "sadece_sabah": return anaVardiya === "sabah";
        case "sadece_aksam": return anaVardiya === "aksam";
        case "sadece_gece": return anaVardiya === "gece";
        default: return false;
    }
}

function vardiyaSuresi(vardiya) {
    const [b, e] = VARDIYA_SAATLERI[vardiya];
    return e - b;
}

// Dünkü vardiyanın bitişi ile bugünkü vardiyanın başlangıcı arasındaki saat farkı
function dinlenmeSaati(oncekiVardiya, sonrakiVardiya) {
    return 24 + VARDIYA_SAATLERI[sonrakiVardiya][0] - VARDIYA_SAATLERI[oncekiVardiya][1];
}

function dinlenmeYeterli(oncekiVardiya, sonrakiVardiya) {
    return !oncekiVardiya || !sonrakiVardiya || dinlenmeSaati(oncekiVardiya, sonrakiVardiya) >= MIN_DINLENME_SAATI;
}

function benzinVardiyaGecisiUygun(oncekiVardiya, sonrakiVardiya) {
    return !(oncekiVardiya === 'aksam' && ['sabah', 'araSabah'].includes(sonrakiVardiya));
}

function haftalikIzinCinsiyetleriUygun(isimler) {
    if (isimler.length !== 2) return true;
    const ilk = personelBul(isimler[0]), ikinci = personelBul(isimler[1]);
    return !!ilk && !!ikinci && !(ilk.cinsiyet === 'K' && ikinci.cinsiyet === 'K');
}

function gundekiVardiya(v, isim) {
    if (!v) return null;
    return vardiyaTipleri.find(t => (v[t] || []).includes(isim)) || null;
}

function kayitliVardiyaGununuBul(onek, tarih, gunCarpani = 1) {
    const anahtar = tarihAnahtar(tarih);
    if (typeof localStorage === 'undefined') return null;
    const donemler = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const kayitAnahtari = localStorage.key(i);
            const eslesme = new RegExp(`^${onek}_(\\d{4}-\\d{2}-\\d{2})_(\\d+)$`).exec(kayitAnahtari || '');
            if (!eslesme) continue;
            const baslangic = tarihCoz(eslesme[1]);
            const ofset = tarihSirasi(tarihCoz(anahtar)) - tarihSirasi(baslangic);
            if (ofset < 0 || ofset >= Number(eslesme[2]) * gunCarpani) continue;
            donemler.push({ anahtar: kayitAnahtari, baslangic: eslesme[1] });
        }
    } catch (e) {
        console.error('Önceki vardiya dönemi okunamadı', e);
        return null;
    }
    donemler.sort((a, b) => b.baslangic.localeCompare(a.baslangic));
    for (const donem of donemler) {
        const kayit = yerelOku(donem.anahtar);
        const gun = Array.isArray(kayit) && kayit.find(v => tarihAnahtar(v.tarih) === anahtar);
        if (gun) return gun;
    }
    return null;
}

function benzinlikGununuBul(tarih) {
    if (oncekiDonemSiniri?.tarih === tarihAnahtar(tarih)) return oncekiDonemSiniri.benzin;
    return vardiyalarGuncel.find(v => tarihAnahtar(v.tarih) === tarihAnahtar(tarih))
        || kayitliVardiyaGununuBul('guzelel_takvim', tarih);
}

function marketGununuBul(tarih) {
    if (oncekiDonemSiniri?.tarih === tarihAnahtar(tarih)) return oncekiDonemSiniri.market;
    return marketVardiyalarGuncel.find(v => tarihAnahtar(v.tarih) === tarihAnahtar(tarih))
        || kayitliVardiyaGununuBul('guzelel_market_takvim', tarih, 7);
}

function oncekiGunIzinDonusuMu(isim, tarih, benzinOnceki = null, marketOnceki = null) {
    const oncekiTarih = gunEkle(tarih, -1);
    if (izinKontrol(isim, oncekiTarih)) return true;
    const fuel = benzinOnceki || benzinlikGununuBul(oncekiTarih);
    const market = marketOnceki || marketGununuBul(oncekiTarih);
    if (fuel && [...haftalikIzinIsimleri(fuel), ...ekIzinliIsimleri(fuel)].includes(isim)) return true;
    return marketIzinliler(market).some(p => (typeof p === 'string' ? p : p.isim) === isim);
}

// onceki: dünkü vardiya ({isim: vardiya}). İki vardiya arası en az MIN_DINLENME_SAATI saat olmalı.
function calisabilir(isim, vardiya, tarih, onceki, odunc = {}) {
    if (izinKontrol(isim, tarih)) return false;
    if (vardiya === 'gece' && odunc.izinDonusleri?.has(isim)) return false;
    // Markete ödünç verilen personel o gün benzinlikte çalışamaz; vardiyaları arası dinlenme de korunur
    if (odunc.bugun?.[isim]) return false;
    if (odunc.yarin?.[isim] && !dinlenmeYeterli(vardiya, odunc.yarin[isim])) return false;
    if (!yetkinlikKontrol(isim, vardiya)) return false;
    if (!kuralKontrol(isim, vardiya, tarih)) return false;
    if (!benzinVardiyaGecisiUygun(onceki[isim], vardiya)) return false;
    if (!dinlenmeYeterli(onceki[isim], vardiya)) return false;
    return true;
}

// ============ VERİ KAYIT / YÜKLEME ============
function yerelOku(anahtar) {
    try {
        const v = localStorage.getItem(anahtar);
        return v ? JSON.parse(v) : null;
    } catch (e) { return null; }
}

async function veriKaydet() {
    localStorage.setItem("guzelel_personeller", JSON.stringify(personeller));
    localStorage.setItem("guzelel_izinler", JSON.stringify(izinler));
    localStorage.setItem("guzelel_hafiza", JSON.stringify(vardiyaHafizasi));
    localStorage.setItem("guzelel_kurallar", JSON.stringify(kurallar));
    localStorage.setItem("guzelel_market_personeller", JSON.stringify(marketPersoneller));
    if (!db) return;
    try {
        await Promise.all([
            setDoc(doc(db, "personeller", "liste"), { data: personeller }),
            setDoc(doc(db, "izinler", "liste"), { data: izinler }),
            setDoc(doc(db, "kurallar", "liste"), { data: kurallar }),
            setDoc(doc(db, "hafiza", "gecmis"), { data: vardiyaHafizasi }),
            setDoc(doc(db, "market_personeller", "liste"), { data: marketPersoneller })
        ]);
    } catch (e) { console.error("Firebase kayıt hatası", e); }
}

async function veriYukle() {
    // Önce yerel veri; bulut verisi varsa üzerine yazar. Bulut ulaşılamazsa yerel veri korunur.
    personeller = yerelOku("guzelel_personeller") || kopya(defaultPersoneller);
    izinler = yerelOku("guzelel_izinler") || [];
    vardiyaHafizasi = yerelOku("guzelel_hafiza") || [];
    kurallar = yerelOku("guzelel_kurallar") || [];
    marketPersoneller = yerelOku("guzelel_market_personeller") || [];
    if (!db) return;
    try {
        const oku = async (koleksiyon, belge) => {
            const snap = await getDoc(doc(db, koleksiyon, belge));
            return snap.exists() ? snap.data().data : null;
        };
        const [p, i, h, k, mp] = await Promise.all([
            oku("personeller", "liste"), oku("izinler", "liste"), oku("hafiza", "gecmis"),
            oku("kurallar", "liste"), oku("market_personeller", "liste")
        ]);
        if (p) personeller = p;
        if (i) izinler = i;
        if (h) vardiyaHafizasi = h;
        if (k) kurallar = k;
        if (mp) marketPersoneller = mp;
    } catch (e) { console.error("Firebase yükleme hatası", e); }
}

function takvimAnahtari(onek, baslangic, adet) {
    return `${onek}_${tarihAnahtar(baslangic)}_${adet}`;
}

async function takvimKaydet(onek, koleksiyon, baslangic, adet, veri) {
    const key = takvimAnahtari(onek, baslangic, adet);
    localStorage.setItem(key, JSON.stringify(veri));
    if (!db) return true;
    try { await setDoc(doc(db, koleksiyon, key), { data: veri }); return true; }
    catch (e) { console.error("Takvim buluta kaydedilemedi", e); return false; }
}

async function takvimOku(onek, koleksiyon, baslangic, adet, hataBildir = false) {
    const key = takvimAnahtari(onek, baslangic, adet);
    const yerel = yerelOku(key);
    if (Array.isArray(yerel) && yerel.length) return yerel;
    if (!db) return null;
    try {
        const snap = await getDoc(doc(db, koleksiyon, key));
        if (snap.exists()) {
            const veri = snap.data().data;
            if (Array.isArray(veri) && veri.length) return veri;
        }
    } catch (e) {
        console.error("Takvim yüklenemedi", e);
        if (hataBildir) throw e;
    }
    return null;
}

async function takvimSil(onek, koleksiyon, baslangic, adet) {
    const key = takvimAnahtari(onek, baslangic, adet);
    localStorage.removeItem(key);
    if (!db) return;
    try { await setDoc(doc(db, koleksiyon, key), { data: [] }); } catch (e) { console.error("Takvim silinemedi", e); }
}

async function sonTakvimKaydet(anahtar, koleksiyon, baslangic, adet, veri) {
    const kayit = { baslangic: tarihAnahtar(baslangic), adet, veri, kaydedildi: Date.now() };
    localStorage.setItem(anahtar, JSON.stringify(kayit));
    if (!db) return true;
    try { await setDoc(doc(db, koleksiyon, 'son_kayit'), { data: kayit }); return true; }
    catch (e) { console.error("Son takvim buluta kaydedilemedi", e); return false; }
}

async function sonTakvimOku(anahtar, koleksiyon) {
    const yerel = yerelOku(anahtar);
    if (!db) return yerel;
    try {
        const snap = await getDoc(doc(db, koleksiyon, 'son_kayit'));
        const bulut = snap.exists() ? snap.data().data : null;
        if (bulut && (!yerel || (bulut.kaydedildi || 0) > (yerel.kaydedildi || 0))) {
            localStorage.setItem(anahtar, JSON.stringify(bulut));
            return bulut;
        }
    } catch (e) { console.error("Son takvim buluttan yüklenemedi", e); }
    return yerel;
}

function eskiTakvimDonemi(onek, maxAdet) {
    const donemler = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        const match = new RegExp(`^${onek}_(\\d{4}-\\d{2}-\\d{2})_(\\d+)$`).exec(key || '');
        if (!match) continue;
        const veri = yerelOku(key), adet = Number(match[2]);
        if (Array.isArray(veri) && veri.length && adet >= 1 && adet <= maxAdet) {
            donemler.push({ baslangic: match[1], adet, veri });
        }
    }
    return donemler.sort((a, b) => b.baslangic.localeCompare(a.baslangic))[0] || null;
}

async function oncekiDonemGununuOku(onek, koleksiyon, tarih, carpan) {
    const hedef = tarihAnahtar(tarih);
    if (db) {
        const snapshot = await getDocs(collection(db, koleksiyon));
        const donemler = [];
        for (const belge of snapshot.docs) {
            const eslesme = new RegExp(`^${onek}_(\\d{4}-\\d{2}-\\d{2})_(\\d+)$`).exec(belge.id);
            if (!eslesme) continue;
            const baslangic = tarihCoz(eslesme[1]);
            const ofset = tarihSirasi(tarih) - tarihSirasi(baslangic);
            if (ofset < 0 || ofset >= Number(eslesme[2]) * carpan) continue;
            const veri = belge.data().data;
            if (!Array.isArray(veri)) throw new Error(`${koleksiyon}: kayıtlı dönem okunamadı`);
            const gun = veri.find(v => v?.tarih && tarihAnahtar(v.tarih) === hedef);
            if (gun) donemler.push({ baslangic: eslesme[1], gun });
        }
        donemler.sort((a, b) => b.baslangic.localeCompare(a.baslangic));
        if (donemler.length) return donemler[0].gun;
    }
    return kayitliVardiyaGununuBul(onek, tarih, carpan);
}

async function oncekiDonemSiniriniHazirla(baslangic) {
    const tarih = gunEkle(baslangic, -1);
    const [benzin, market] = await Promise.all([
        oncekiDonemGununuOku('guzelel_takvim', 'takvimler', tarih, 1),
        oncekiDonemGununuOku('guzelel_market_takvim', 'market_takvimler', tarih, 7)
    ]);
    if (benzin && !vardiyaTipleri.every(t => !benzin[t] || Array.isArray(benzin[t]))) {
        throw new Error('Önceki benzinlik çizelgesi geçersiz');
    }
    if (market && !marketNormalize([market])) throw new Error('Önceki market çizelgesi geçersiz');
    if ((!benzin || !market) && !confirm(
        `${tarihEtiketi(tarih)} için ${[!benzin && 'benzinlik', !market && 'market'].filter(Boolean).join(' ve ')} kaydı bulunamadı. Önceki günün dinlenmesi doğrulanamayacak. Yine de devam edilsin mi?`
    )) return false;
    oncekiDonemSiniri = { tarih: tarihAnahtar(tarih), benzin, market };
    return true;
}

function benzinVardiyaHaritasi(gun) {
    const sonuc = {};
    for (const tip of vardiyaTipleri) for (const isim of gun?.[tip] || []) sonuc[isim] = tip;
    return sonuc;
}

// ============ BENZİNLİK VARDİYA ÜRETİMİ ============
function oncekiGunVardiyalari(baslangic) {
    const dun = tarihAnahtar(gunEkle(baslangic, -1));
    const onceki = {};
    for (const h of vardiyaHafizasi) {
        if (tarihAnahtar(h.tarih) === dun) onceki[h.personel] = h.vardiya;
    }
    return onceki;
}

// Dönem öncesi (hafıza) toplam, gece ve hafta sonu yükü
function gecmisSayaclari(baslangic) {
    const g = {};
    personeller.forEach(p => g[p.isim] = { toplam: 0, gece: 0, hs: 0 });
    const sinir = tarihAnahtar(baslangic);
    for (const h of vardiyaHafizasi) {
        if (!g[h.personel] || tarihAnahtar(h.tarih) >= sinir) continue;
        const yuk = vardiyaSuresi(h.vardiya) / REFERANS_SAAT;
        g[h.personel].toplam += yuk;
        if (h.vardiya === 'gece') g[h.personel].gece += yuk;
        if (h.haftasonu) g[h.personel].hs += yuk;
    }
    return g;
}

// Personelin izin/kural nedeniyle çalışabildiği gün sayısı (en az 1)
function musaitGunSayilari(tarihler) {
    const m = {};
    for (const p of personeller) {
        m[p.isim] = Math.max(1, tarihler.filter(t =>
            !izinKontrol(p.isim, t) && !marketCalismaHaritasi(t)[p.isim]
            && vardiyaTipleri.some(v => yetkinlikKontrol(p.isim, v) && kuralKontrol(p.isim, v, t))
        ).length);
    }
    return m;
}

function rastgeleUretec(tohum) {
    let a = tohum >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function marketSaatleriniHesapla(personelIsimleri, tarihler) {
    const yuk = marketYukunuHesapla(personelIsimleri, tarihler);
    return Object.fromEntries(personelIsimleri.map(isim => [isim, yuk[isim].toplamSaat]));
}

function marketYukunuHesapla(personelIsimleri, tarihler) {
    const dahil = new Set(tarihler.map(tarihAnahtar));
    const yuk = Object.fromEntries(personelIsimleri.map(isim =>
        [isim, { toplamSaat: 0, geceSaat: 0, haftaSonuSaat: 0 }]
    ));
    for (const v of marketVardiyalarGuncel) {
        if (!dahil.has(tarihAnahtar(v.tarih))) continue;
        const haftaSonu = [0, 6].includes(new Date(v.tarih).getDay());
        for (const [isim, vardiya] of Object.entries(marketOncekiVardiyalar(v))) {
            if (!yuk[isim]) continue;
            const saat = vardiyaSuresi(vardiya);
            yuk[isim].toplamSaat += saat;
            if (vardiya.startsWith('gece')) yuk[isim].geceSaat += saat;
            if (haftaSonu) yuk[isim].haftaSonuSaat += saat;
        }
    }
    return yuk;
}

function marketCalismaHaritasi(tarih) {
    const anahtar = tarihAnahtar(tarih);
    const v = marketVardiyalarGuncel.find(x => tarihAnahtar(x.tarih) === anahtar);
    return v ? marketOncekiVardiyalar(v) : {};
}

function gunlukBenzinCalisanlari(v) {
    return vardiyaTipleri.flatMap(t => v[t] || []);
}

function haftalikIzinIsmi(v) {
    return haftalikIzinIsimleri(v)[0] || null;
}

function haftalikIzinIsimleri(v) {
    if (Array.isArray(v.haftalikIzinliler)) return [...new Set(v.haftalikIzinliler.filter(Boolean))];
    const ilk = v.haftalikIzinli || (v.izinli || []).find(n => !izinKontrol(n, v.tarih));
    return ilk ? [ilk] : [];
}

function ekIzinliIsimleri(v) {
    const haftalik = new Set(haftalikIzinIsimleri(v));
    if (Array.isArray(v.ekIzinliler)) return [...new Set(v.ekIzinliler.filter(n => !haftalik.has(n)))];
    return [...new Set((v.izinli || []).filter(n => !haftalik.has(n)))];
}

function izinlileriGuncelle(v) {
    const haftalikIzinliler = haftalikIzinIsimleri(v);
    v.haftalikIzinliler = haftalikIzinliler;
    v.haftalikIzinli = haftalikIzinliler[0] || null;
    const ekIzinliler = ekIzinliIsimleri(v).filter(n => !haftalikIzinliler.includes(n));
    v.ekIzinliler = ekIzinliler;
    v.izinli = [...new Set([...haftalikIzinliler, ...ekIzinliler])];
}

function haftalikIzinGuncelle(v, tercih) {
    const tarih = new Date(v.tarih);
    const calisan = new Set(gunlukBenzinCalisanlari(v));
    const haftalikIzinliler = haftalikIzinIsimleri(v);
    const ekIzinliler = ekIzinliIsimleri(v);
    const digerHaftalikIzinliler = haftalikIzinliler.slice(1);
    const uygunlar = personeller.filter(p => !calisan.has(p.isim) && !ekIzinliler.includes(p.isim)
        && !digerHaftalikIzinliler.includes(p.isim)
        && !izinKontrol(p.isim, tarih)
        && !marketCalismaHaritasi(tarih)[p.isim]);
    if (!uygunlar.length) return false;
    let haftalikIzinli = uygunlar.find(p => p.isim === tercih)
        || uygunlar.find(p => p.isim === v.haftalikIzinli)
        || uygunlar.find(p => p.isim === (v.izinli || [])[0]);
    if (digerHaftalikIzinliler.length === 1) {
        const diger = personelBul(digerHaftalikIzinliler[0]);
        const izinAdaylari = uygunlar.filter(p => !(diger?.cinsiyet === 'K' && p.cinsiyet === 'K'));
        if (!izinAdaylari.length) return false;
        if (!haftalikIzinli || (diger?.cinsiyet === 'K' && haftalikIzinli.cinsiyet === 'K')) {
            haftalikIzinli = izinAdaylari.find(p => p.isim === tercih)
                || izinAdaylari.find(p => p.isim === v.haftalikIzinli)
                || izinAdaylari.find(p => p.isim === (v.izinli || [])[0]);
        }
        if (!haftalikIzinli || (diger?.cinsiyet === 'K' && haftalikIzinli.cinsiyet === 'K')) {
            const izinSayisi = Object.fromEntries(personeller.map(p => [p.isim, 0]));
            for (const gun of vardiyalarGuncel) {
                for (const isim of haftalikIzinIsimleri(gun)) {
                    if (isim in izinSayisi) izinSayisi[isim]++;
                }
            }
            izinAdaylari.sort((a, b) => izinSayisi[a.isim] - izinSayisi[b.isim] || a.isim.localeCompare(b.isim, 'tr'));
            haftalikIzinli = izinAdaylari[0];
        }
    }
    if (!haftalikIzinli) {
        const izinSayisi = Object.fromEntries(personeller.map(p => [p.isim, 0]));
        for (const gun of vardiyalarGuncel) {
            for (const isim of haftalikIzinIsimleri(gun)) {
                if (isim in izinSayisi) izinSayisi[isim]++;
            }
        }
        uygunlar.sort((a, b) => izinSayisi[a.isim] - izinSayisi[b.isim] || a.isim.localeCompare(b.isim, 'tr'));
        haftalikIzinli = uygunlar[0];
    }
    v.haftalikIzinliler = [haftalikIzinli.isim, ...digerHaftalikIzinliler];
    izinlileriGuncelle(v);
    v.yedek = gunlukDinlenmeDurumu(v).yedek;
    return true;
}

// Adalet özeti gerçek saatleri (benzinlik + market), gece/hafta sonu yükünü ve haftalık izin sayısını karşılaştırır.
function adaletOzeti(vardiyalar) {
    const tarihler = vardiyalar.map(v => new Date(v.tarih));
    const marketYuk = marketYukunuHesapla(personeller.map(p => p.isim), tarihler);
    const d = {};
    personeller.forEach(p => d[p.isim] = {
        toplamSaat: marketYuk[p.isim].toplamSaat,
        geceSaat: marketYuk[p.isim].geceSaat,
        haftaSonuSaat: marketYuk[p.isim].haftaSonuSaat,
        haftalikIzin: 0
    });
    for (const v of vardiyalar) {
        for (const tip of vardiyaTipleri) {
            for (const n of (v[tip] || [])) {
                if (!d[n]) continue;
                const saat = vardiyaSuresi(tip);
                d[n].toplamSaat += saat;
                if (tip === 'gece') d[n].geceSaat += saat;
                if (v.haftasonu) d[n].haftaSonuSaat += saat;
            }
        }
        for (const isim of haftalikIzinIsimleri(v)) {
            if (d[isim]) d[isim].haftalikIzin++;
        }
    }
    const fark = (liste) => liste.length ? Math.max(...liste) - Math.min(...liste) : 0;
    const toplamFark = fark(personeller.map(p => d[p.isim].toplamSaat));
    const hsFark = fark(personeller.map(p => d[p.isim].haftaSonuSaat));
    const geceFark = fark(personeller.filter(p => yetkinlikKontrol(p.isim, 'gece')).map(p => d[p.isim].geceSaat));
    const izinFark = fark(personeller.map(p => d[p.isim].haftalikIzin));
    const donemKatsayisi = 1 / Math.max(1, vardiyalar.length);
    const ceza = (toplamFark + hsFark * 1.5 + geceFark * 1.5 + izinFark * 8) * donemKatsayisi;
    const skor = Math.max(0, Math.round(100 - ceza));
    return {
        toplamFark: +toplamFark.toFixed(1),
        hsFark: +hsFark.toFixed(1),
        geceFark: +geceFark.toFixed(1),
        izinFark,
        skor,
        ceza
    };
}

function haftalikIzinPlani(tarihler, rng) {
    const plan = tarihler.map(() => []);
    for (let bas = 0; bas < tarihler.length; bas += 7) {
        const hafta = tarihler.slice(bas, bas + 7);
        const tamHafta = hafta.length === 7;
        const adaylar = personeller.map(p => {
            const gunler = hafta.map((t, i) => {
                const marketYarin = marketCalismaHaritasi(gunEkle(t, 1))[p.isim];
                if (izinKontrol(p.isim, t) || marketCalismaHaritasi(t)[p.isim]
                    || (marketYarin && VARDIYA_SAATLERI[marketYarin][0] === 0)) return null;
                const calisamaz = !vardiyaTipleri.some(v =>
                    yetkinlikKontrol(p.isim, v) && kuralKontrol(p.isim, v, t));
                return { i, calisamaz, sira: rng() };
            }).filter(Boolean);
            return { p, gunler, sira: rng(), tamamenIzinli: hafta.every(t => izinKontrol(p.isim, t)) };
        }).filter(a => !a.tamamenIzinli);
        if (tamHafta && adaylar.some(a => !a.gunler.length)) {
            const isim = adaylar.find(a => !a.gunler.length).p.isim;
            return { hata: `${isim} için bu hafta yıllık izin ve market görevleri dışında haftalık izin günü bulunamadı.` };
        }
        adaylar.sort((a, b) => a.gunler.length - b.gunler.length || a.sira - b.sira);
        const hedef = tamHafta ? adaylar.length : Math.min(adaylar.length, hafta.length * 2);
        if (hedef < hafta.length || hedef > hafta.length * 2) {
            return { hata: `${tarihEtiketi(hafta[0])} başlayan dönemde kişi başına bir ve günde 1–2 haftalık izin dağıtılamıyor.` };
        }
        const erkekSayisi = adaylar.filter(a => a.p.cinsiyet === 'E').length;
        if (hedef - hafta.length > Math.min(erkekSayisi, Math.floor(hedef / 2))) {
            return {
                hata: `${tarihEtiketi(hafta[0])} başlayan haftada herkesin haftalık iznini koruyup aynı gün iki kadın izinli olmadan dağıtmak mümkün değil.`,
                hataKodu: 'haftalik-izin-cinsiyet'
            };
        }
        let dugum = 0;
        const sec = (i, sayi) => {
            if (++dugum > 100000) return false;
            if (sayi === hedef) return plan.slice(bas, bas + hafta.length).every(g => g.length);
            if (i === adaylar.length || sayi + adaylar.length - i < hedef) return false;
            const a = adaylar[i];
            const gunler = a.gunler.filter(g => plan[bas + g.i].length < 2)
                .sort((x, y) => Number(y.calisamaz) - Number(x.calisamaz)
                    || plan[bas + x.i].length - plan[bas + y.i].length || x.sira - y.sira);
            for (const gun of gunler) {
                const izinliler = plan[bas + gun.i];
                if (izinliler.length && personelBul(izinliler[0]).cinsiyet === 'K' && a.p.cinsiyet === 'K') continue;
                izinliler.push(a.p.isim);
                if (sec(i + 1, sayi + 1)) return true;
                izinliler.pop();
            }
            return !tamHafta && sec(i + 1, sayi);
        };
        if (!sec(0, 0)) {
            return { hata: `${tarihEtiketi(hafta[0])} başlayan dönemde market görevleri ve izinlerle uyumlu haftalık izin planı bulunamadı.` };
        }
    }
    return { plan };
}

function vardiyaUret(gunAdet, baslangic, hafizaKullan, deneme) {
    const rng = rastgeleUretec(deneme * 7919 + 13);
    const sayac = {};
    const tarihler = Array.from({ length: gunAdet }, (_, i) => gunEkle(baslangic, i));
    const marketSaat = marketSaatleriniHesapla(personeller.map(p => p.isim), tarihler);
    personeller.forEach(p => sayac[p.isim] = {
        toplamSaat: marketSaat[p.isim] || 0, geceSaat: 0, haftaSonuSaat: 0, haftalikIzin: 0, gunluk: []
    });
    const gecmis = hafizaKullan ? gecmisSayaclari(baslangic) : null;
    const gecmisDeger = (isim, alan) => gecmis ? gecmis[isim][alan] * 0.5 : 0;
    const musait = musaitGunSayilari(tarihler);
    const n = personeller.length;
    const calismaGunleri = {};
    const izinPlani = haftalikIzinPlani(tarihler, rng);
    if (izinPlani.hata) return izinPlani;
    for (const marketGun of marketVardiyalarGuncel) {
        const ofset = tarihSirasi(marketGun.tarih) - tarihSirasi(baslangic);
        if (ofset < 0 || ofset >= gunAdet) continue;
        const hafta = Math.floor(ofset / 7);
        const gunSeti = calismaGunleri[hafta] || (calismaGunleri[hafta] = {});
        for (const isim of Object.keys(marketOncekiVardiyalar(marketGun))) {
            const tarihlerSeti = gunSeti[isim] || (gunSeti[isim] = new Set());
            tarihlerSeti.add(tarihAnahtar(marketGun.tarih));
        }
    }
    const haftalikCalismaGun = (hafta, isim) => calismaGunleri[hafta]?.[isim]?.size || 0;
    const oncekiTarih = gunEkle(baslangic, -1);
    let onceki = {
        ...(hafizaKullan ? oncekiGunVardiyalari(baslangic) : {}),
        ...benzinVardiyaHaritasi(benzinlikGununuBul(oncekiTarih)),
        ...marketOncekiVardiyalar(marketGununuBul(oncekiTarih))
    };
    const vardiyalar = [];
    const uyarilar = [];

    for (let gun = 0; gun < gunAdet; gun++) {
        const tarih = gunEkle(baslangic, gun);
        const hafta = Math.floor(gun / 7);
        const haftasonu = tarih.getDay() === 0 || tarih.getDay() === 6;
        let atama, kullanilan, dugum, slotlar;
        const marketBugun = marketCalismaHaritasi(tarih);
        const marketYarin = marketCalismaHaritasi(gunEkle(tarih, 1));
        const marketDun = marketCalismaHaritasi(gunEkle(tarih, -1));
        const oncekiTarih = gunEkle(tarih, -1);
        const oncekiBenzinGun = gun > 0 ? vardiyalar[gun - 1] : benzinlikGununuBul(oncekiTarih);
        const oncekiMarketGun = marketGununuBul(oncekiTarih);
        const izinDonusleri = new Set(personeller
            .filter(p => oncekiGunIzinDonusuMu(p.isim, tarih, oncekiBenzinGun, oncekiMarketGun))
            .map(p => p.isim));
        const odunc = { bugun: marketBugun, yarin: marketYarin, izinDonusleri };
        const etkinOnceki = { ...onceki, ...marketDun };
        const haftalikIzinliler = izinPlani.plan[gun];
        const uygunPersoneller = personeller.filter(p => !izinKontrol(p.isim, tarih)
            && !marketBugun[p.isim] && !haftalikIzinliler.includes(p.isim));
        const slotSecenekleri = [];
        for (let araSabah = 0; araSabah <= KAPASITE.araSabah; araSabah++) {
            for (let araAksam = 0; araAksam <= KAPASITE.araAksam; araAksam++) {
                const kalan = uygunPersoneller.length - 2 - araSabah - araAksam;
                for (let sabah = 1; sabah < kalan; sabah++) {
                    const aksam = kalan - sabah;
                    const eksik = Math.max(0, 3 - sabah) + Math.max(0, 3 - aksam);
                    const fazla = Math.max(0, sabah - 3) + Math.max(0, aksam - 3);
                    slotSecenekleri.push({ eksik, fazla, fark: Math.abs(sabah - aksam), slotlar: [
                        'gece', 'gece', ...Array(araSabah).fill('araSabah'),
                        ...Array(araAksam).fill('araAksam'), ...Array(sabah).fill('sabah'),
                        ...Array(aksam).fill('aksam')
                    ] });
                }
            }
        }
        slotSecenekleri.sort((a, b) => a.eksik - b.eksik || a.fazla - b.fazla || a.fark - b.fark);
        // Düşük puan = öncelikli. İzin nedeniyle az müsait olanın yükü gün sayısına oranlanır.
        const puanla = (p, idx, v) => {
            const s = sayac[p.isim];
            const oran = (s.toplamSaat + gecmisDeger(p.isim, 'toplam') * REFERANS_SAAT) / musait[p.isim];
            const gecePuan = v === 'gece' ? s.geceSaat + Math.min(gecmisDeger(p.isim, 'gece') * REFERANS_SAAT, 24) : 0;
            const hsPuan = haftasonu ? s.haftaSonuSaat + gecmisDeger(p.isim, 'hs') * REFERANS_SAAT : 0;
            const sira = deneme === 0 ? ((idx - gun) % n + n) % n : rng() * n;
            const son7 = s.gunluk.slice(-6).reduce((t, x) => t + x, 0);
            const aktif = personelAktifMi(p);
            const durumTercihi = v === 'gece' ? (aktif ? 2000 : -1000)
                : v === 'sabah' ? (aktif ? -800 : -300) : 0;
            return oran * 1000 + gecePuan * 20 + hsPuan * 10 + son7 * 3
                + durumTercihi + sira;
        };
        const puanlar = Object.fromEntries(vardiyaTipleri.map(v => [v,
            uygunPersoneller.map((p, idx) => puanla(p, idx, v))]));
        const ekipDengePuani = (p, v) => {
            if (!['gece', 'sabah'].includes(v) || !atama[v].length) return 0;
            const aktifSayisi = atama[v].filter(isim => personelAktifMi(personelBul(isim))).length;
            const pasifSayisi = atama[v].length - aktifSayisi;
            return (aktifSayisi > pasifSayisi) === personelAktifMi(p) ? 2500 : -2500;
        };
        const durumOnceligi = (a, b, v) => {
            if (v === 'aksam') {
                return Number(!personelAktifMi(a.p)) - Number(!personelAktifMi(b.p));
            }
            if (!['gece', 'sabah'].includes(v) || !atama[v].length) return 0;
            const aktifSayisi = atama[v].filter(isim => personelAktifMi(personelBul(isim))).length;
            const pasifSayisi = atama[v].length - aktifSayisi;
            if (aktifSayisi === pasifSayisi) return 0;
            const aktifIsteniyor = aktifSayisi < pasifSayisi;
            return Number(personelAktifMi(a.p) !== aktifIsteniyor)
                - Number(personelAktifMi(b.p) !== aktifIsteniyor);
        };

        const coz = (i) => {
            if (i === slotlar.length) return true;
            if (++dugum > 50000) return false;
            const v = slotlar[i];
            const kadinSayisi = atama[v].filter(x => personelBul(x).cinsiyet === "K").length;
            const sonIndex = atama[v].length
                ? uygunPersoneller.findIndex(p => p.isim === atama[v][atama[v].length - 1]) : -1;
            const sonAtanan = atama[v].length ? personelBul(atama[v][atama[v].length - 1]) : null;
            const adaylar = uygunPersoneller
                .map((p, idx) => ({ p, idx }))
                .filter(({ p, idx }) => (idx > sonIndex
                    || (sonAtanan && durumOnceligi({ p }, { p: sonAtanan }, v) < 0))
                    && !kullanilan.has(p.isim)
                    && haftalikCalismaGun(hafta, p.isim) < 6
                    && calisabilir(p.isim, v, tarih, etkinOnceki, odunc)
                    && !(p.cinsiyet === "K" && kadinSayisi >= (v === 'aksam' ? MAX_KADIN_AKSAM : MAX_KADIN)))
                .map(({ p, idx }) => ({ p, puan: puanlar[v][idx] + ekipDengePuani(p, v) }))
                .sort((a, b) => {
                    const geceOnceligi = v === 'gece'
                        ? Number(etkinOnceki[b.p.isim] === 'sabah') - Number(etkinOnceki[a.p.isim] === 'sabah')
                        : 0;
                    return geceOnceligi || durumOnceligi(a, b, v) || a.puan - b.puan;
                });
            for (const { p } of adaylar) {
                atama[v].push(p.isim);
                kullanilan.add(p.isim);
                if (coz(i + 1)) return true;
                atama[v].pop();
                kullanilan.delete(p.isim);
            }
            return false;
        };

        let cozuldu = false;
        for (let s = 0; s < slotSecenekleri.length && !cozuldu; s++) {
            slotlar = slotSecenekleri[s].slotlar;
            atama = Object.fromEntries(vardiyaTipleri.map(t => [t, []]));
            kullanilan = new Set();
            dugum = 0;
            cozuldu = coz(0);
            if (cozuldu) {
                if (atama.sabah.length < 3 || atama.aksam.length < 3) {
                    uyarilar.push(`${tarih.toLocaleDateString('tr-TR')}: ana vardiya kadrosu eksik (${atama.gece.length}/${atama.sabah.length}/${atama.aksam.length})`);
                }
            }
        }
        if (!cozuldu) {
            return { hata: `${tarih.toLocaleDateString('tr-TR')} için izinli ve markette çalışanlar dışındaki ${uygunPersoneller.length} personelin tamamı vardiya kapasitesi, yetkinlik veya dinlenme kurallarıyla yerleştirilemedi. Personel ve kuralları kontrol edin.` };
        }

        const yeniOnceki = {};
        const atananlar = new Set();
        for (const v of vardiyaTipleri) {
            for (const x of atama[v]) {
                const sure = vardiyaSuresi(v);
                sayac[x].toplamSaat += sure;
                if (v === 'gece') sayac[x].geceSaat += sure;
                if (haftasonu) sayac[x].haftaSonuSaat += sure;
                yeniOnceki[x] = v;
                atananlar.add(x);
                const gunSeti = calismaGunleri[hafta] || (calismaGunleri[hafta] = {});
                const tarihlerSeti = gunSeti[x] || (gunSeti[x] = new Set());
                tarihlerSeti.add(tarihAnahtar(tarih));
            }
        }
        haftalikIzinliler.forEach(isim => sayac[isim].haftalikIzin++);
        onceki = yeniOnceki;

        vardiyalar.push({
            tarih,
            ...atama,
            haftalikIzinli: haftalikIzinliler[0],
            haftalikIzinliler,
            ekIzinliler: [],
            yedek: [],
            izinli: haftalikIzinliler,
            haftasonu
        });
        personeller.forEach(p => sayac[p.isim].gunluk.push(yeniOnceki[p.isim] ? vardiyaSuresi(yeniOnceki[p.isim]) : 0));
        if (slotlar.length < 8 || slotlar.filter(t => t.startsWith('ara')).length < 2) {
            const doldurulmayan = vardiyaTipleri.filter(t => KAPASITE[t] === 1 && !atama[t].length);
            if (doldurulmayan.length && uygunPersoneller.some(p => p.cinsiyet === 'K' && yetkinlikKontrol(p.isim, doldurulmayan[0]) && !atananlar.has(p.isim))) {
                uyarilar.push(`${tarih.toLocaleDateString('tr-TR')}: ara vardiya personel/izin kapasitesi nedeniyle boş bırakıldı.`);
            }
        }
    }
    return { vardiyalar, uyarilar, anaKadroEksigi: vardiyalar.reduce((sum, v) =>
        sum + Math.max(0, 3 - v.sabah.length) + Math.max(0, 3 - v.aksam.length), 0) };
}

// Birden fazla deneme üretir; eksik kadro az ve adalet cezası düşük olanı seçer.
function vardiyaOlusturYeni(gunAdet, baslangic, hafizaKullan, denemeSayisi = Math.max(6, Math.round(600 / gunAdet))) {
    let en = null, enPuan = Infinity, hata = null;
    for (let d = 0; d < denemeSayisi; d++) {
        const r = vardiyaUret(gunAdet, baslangic, hafizaKullan, d);
        if (r.hata) {
            hata = r.hata;
            if (r.hataKodu === 'haftalik-izin-cinsiyet') return r;
            continue;
        }
        const araVardiyaSayisi = r.vardiyalar.reduce((sum, v) => sum + v.araSabah.length + v.araAksam.length, 0);
        const puan = r.anaKadroEksigi * 10000 - araVardiyaSayisi * 100 + adaletOzeti(r.vardiyalar).ceza;
        if (puan < enPuan) { enPuan = puan; en = r; }
    }
    return en || { hata: hata || 'Kurallara uygun vardiya dağılımı bulunamadı.' };
}

function benzinlikParametreleri() {
    let gunSayisi = parseInt($('gunSayisi').value);
    if (!(gunSayisi >= 1)) gunSayisi = 14;
    gunSayisi = Math.min(gunSayisi, 90);
    const baslangic = tarihCoz($('baslangicTarihi').value) || bugun();
    return { gunSayisi, baslangic };
}

function takvimiGoster(v, mesaj) {
    vardiyalarGuncel = v;
    originalVardiyalar = kopya(v);
    tabloyuGoster(v);
    istatistikGoster(v);
    $('tabloKarti').style.display = 'block';
    mesajGoster('kontrolMesaji', 'basarili', mesaj);
}

function hafizayiGuncelle(vardiyalar) {
    vardiyaHafizasi = [];
    for (const v of vardiyalar) {
        const t = tarihAnahtar(v.tarih);
        for (const tip of vardiyaTipleri) {
            for (const p of (v[tip] || [])) vardiyaHafizasi.push({ tarih: t, personel: p, vardiya: tip, haftasonu: v.haftasonu });
        }
    }
}

// zorla=true: kayıtlı takvimi yok sayıp yeniden üretir
async function takvimOlustur(zorla = false, acilisKaydi = null, kayitBekleniyor = false) {
    const { gunSayisi, baslangic } = benzinlikParametreleri();
    const hafizaKullan = $('hafizaKullan').value === 'evet';

    if (zorla !== true) {
        const kayitli = acilisKaydi || await takvimOku("guzelel_takvim", "takvimler", baslangic, gunSayisi);
        const gecerli = Array.isArray(kayitli) && kayitli.length && kayitli.every(v =>
            v && !Number.isNaN(new Date(v.tarih).getTime()) && ['gece', 'sabah', 'aksam'].every(t => Array.isArray(v[t])));
        if (gecerli) {
            if (duzenlemeModu) duzenlemeModunuKapat();
            const v = kayitli.map(x => ({ ...x, tarih: new Date(x.tarih), izinli: x.izinli || [] }));
            sonBaslangic = baslangic; sonGunSayisi = gunSayisi;
            benzinTaslak = false;
            const yeniFormat = v.every(x => Array.isArray(x.araSabah) && Array.isArray(x.araAksam) && x.haftalikIzinli);
            takvimiGoster(v, yeniFormat
                ? '✅ Kayıtlı takvim yüklendi.'
                : '⚠️ Bu kayıt ara vardiya öncesi oluşturulmuş. Yeni ara vardiyaları ve günlük haftalık izni eklemek için "VARDİYASINI YENİDEN OLUŞTUR" düğmesine basın.');
            return;
        }
        if (kayitli || kayitBekleniyor) {
            mesajGoster('kontrolMesaji', 'uyari', '⚠️ Kayıtlı benzinlik çizelgesi okunamadı; kayıt silinmedi. Yeniden oluşturmak için ilgili düğmeyi kullanın.');
            $('tabloKarti').style.display = 'block';
            return;
        }
    }

    const sonuc = vardiyaOlusturYeni(gunSayisi, baslangic, hafizaKullan);
    if (sonuc.hata) {
        mesajGoster('kontrolMesaji', 'uyari', '⚠️ ' + sonuc.hata);
        $('tabloKarti').style.display = 'block';
        if (!vardiyalarGuncel.length) $('istatistikAlan').style.display = 'none';
        return;
    }
    if (duzenlemeModu) duzenlemeModunuKapat();
    sonBaslangic = baslangic; sonGunSayisi = gunSayisi;
    benzinTaslak = true;
    takvimiGoster(sonuc.vardiyalar, '✅ Yeni vardiyalar oluşturuldu. Kaydetmek için Düzenle → Onayla.');
    if (sonuc.uyarilar.length) {
        $('kontrolMesaji').innerHTML += `<div class="uyari">⚠️ ${esc(sonuc.uyarilar.slice(0, 5).join(' | '))}${sonuc.uyarilar.length > 5 ? ` (+${sonuc.uyarilar.length - 5} gün daha)` : ''}</div>`;
    }
}

// ============ BENZİNLİK TABLO ============
// Yıllık izinli personel tabloda gösterilmez; yalnızca o gün dinlenenler listelenir
function gorunenIzinliler(v) {
    const t = new Date(v.tarih);
    return (v.izinli || []).filter(n => !izinKontrol(n, t));
}

function gunlukDinlenmeDurumu(v) {
    const t = new Date(v.tarih);
    const haftalikIzinliler = haftalikIzinIsimleri(v);
    const haftalik = haftalikIzinliler[0] || null;
    const ekIzinliler = ekIzinliIsimleri(v).filter(n => !haftalikIzinliler.includes(n) && !izinKontrol(n, t));
    const yillik = personeller.filter(p => izinKontrol(p.isim, t)).map(p => p.isim);
    const calisan = new Set(gunlukBenzinCalisanlari(v));
    const yedek = personeller.map(p => p.isim).filter(n =>
        !calisan.has(n) && !haftalikIzinliler.includes(n) && !ekIzinliler.includes(n)
        && !yillik.includes(n) && !marketCalismaHaritasi(t)[n]
    );
    return { haftalik, haftalikIzinliler, ekIzinliler, yillik, yedek };
}

function etiket(p) {
    const kadin = getKadinlar().includes(p);
    return `<span class="personel-etiket ${kadin ? 'kadin' : 'erkek'}" data-p="${esc(p)}">${esc(p)}</span>`;
}

function tabloyuGoster(vardiyalar) {
    if (!Array.isArray(vardiyalar) || vardiyalar.length === 0) {
        $('tabloAlan').innerHTML = '<div class="uyari">Henüz vardiya oluşturulmamış.</div>';
        return;
    }
    let html = `<table class="vardiya-tablosu"><thead><tr><th>TARİH / GÜN</th>${vardiyaTipleri.map(t =>
        `<th>${t === 'gece' ? '🌙 GECE' : t === 'sabah' ? '☀️ SABAH' : t === 'aksam' ? '🌆 AKŞAM' : t === 'araSabah' ? '👩 ARA SABAH' : '👩 ARA AKŞAM'}<br><span style="font-size:10px;">${saatler[t]}</span></th>`
    ).join('')}<th>📌 HAFTALIK İZİN / YEDEK</th><th>🏖️ YILLIK İZİN</th></tr></thead><tbody>`;
    vardiyalar.forEach((v, i) => {
        const t = new Date(v.tarih);
        const hsNot = (t.getDay() === 0 || t.getDay() === 6) ? ' 🟡' : '';
        const dinlenme = gunlukDinlenmeDurumu(v);
        html += `<tr data-gun="${i}">
            <td class="tarih-hucre"><strong>${tarihEtiketi(t)}${hsNot}</strong></td>
            ${vardiyaTipleri.map(tip => {
                const personel = (v[tip] || []).map(etiket).join('');
                const bosAra = duzenlemeModu && tip.startsWith('ara') && !personel
                    ? `<button class="ara-ekle-btn" data-gun="${i}" data-vardiya="${tip}" type="button">➕ Kadın personel ekle</button>`
                    : '<span class="vardiya-bos">—</span>';
                return `<td class="${tip}-hucre vardiya-hucre" data-vardiya="${tip}">${personel || bosAra}</td>`;
            }).join('')}
            <td class="benz-izinli-td" data-gun="${i}">
                ${dinlenme.haftalikIzinliler.length ? dinlenme.haftalikIzinliler.map(n => `<span class="personel-etiket izin">${esc(n)}</span>`).join(' ') : '<span class="vardiya-bos">Haftalık izin atanmamış</span>'}
                ${dinlenme.ekIzinliler.length ? `<br><small class="ek-izinli-aciklama"><span class="ek-izinli-baslik">Ek izinli: </span>${dinlenme.ekIzinliler.map(n => `<span class="ek-izinli-etiket">${esc(n)}${duzenlemeModu ? ` <button type="button" class="ek-izinli-cikar" data-gun="${i}" data-p="${esc(n)}" aria-label="${esc(n)} ek iznini kaldır">✖</button>` : ''}</span>`).join(' ')}</small>` : ''}
                ${dinlenme.yedek.length ? `<br><small class="yedek-aciklama">Yedek: ${dinlenme.yedek.map(esc).join(', ')}</small>` : ''}
                ${duzenlemeModu ? `<br><button class="izinli-ekle-btn" data-gun="${i}" style="margin-top:5px; padding:2px 8px; font-size:10px;">🔄 Haftalık izinliyi seç</button> <button class="ek-izinli-ekle-btn" data-gun="${i}" style="margin-top:5px; padding:2px 8px; font-size:10px;">➕ Ek izinli ekle</button>` : ''}
            </td>
            <td class="yillik-izin-td">${dinlenme.yillik.length ? dinlenme.yillik.map(n => `<span class="personel-etiket izin">${esc(n)}</span>`).join('') : '<span class="vardiya-bos">—</span>'}</td>
        </tr>`;
    });
    html += `</tbody></table>`;
    $('tabloAlan').innerHTML = html;

    if (!duzenlemeModu) return;
    document.querySelectorAll('.vardiya-hucre .personel-etiket').forEach(span => {
        span.style.cursor = 'pointer';
        span.addEventListener('click', (e) => { e.stopPropagation(); acDropdown(span); });
    });
    document.querySelectorAll('.izinli-ekle-btn').forEach(btn => {
        btn.addEventListener('click', (e) => { e.stopPropagation(); benzIzinliEkle(parseInt(btn.dataset.gun), btn); });
    });
    document.querySelectorAll('.ek-izinli-ekle-btn').forEach(btn => {
        btn.addEventListener('click', (e) => { e.stopPropagation(); ekIzinliEkle(parseInt(btn.dataset.gun), btn); });
    });
    document.querySelectorAll('.ek-izinli-cikar').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            ekIzinliCikar(parseInt(btn.dataset.gun), btn.dataset.p);
        });
    });
    document.querySelectorAll('.ara-ekle-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            bosAraVardiyayaEkle(parseInt(btn.dataset.gun), btn.dataset.vardiya, btn);
        });
    });
    document.querySelectorAll('.izinli-cikar').forEach(span => {
        span.addEventListener('click', (e) => {
            e.stopPropagation();
            benzIzinliCikar(parseInt(span.closest('.benz-izinli-td').dataset.gun), span.dataset.p);
        });
    });
    document.querySelectorAll('.benz-izinli-item').forEach(el => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', (e) => {
            if (e.target.classList.contains('izinli-cikar')) return;
            e.stopPropagation();
            benzIzinliDegistir(parseInt(el.dataset.gun), el.dataset.izinli, el);
        });
    });
}

// ============ ORTAK AÇILIR MENÜ ============
// secenekler: [{ metin, islem, baslik }]
function menuAc(anchor, secenekler, sinif = 'personel-dropdown') {
    menuKapat();
    const dropdown = document.createElement('div');
    dropdown.className = sinif;
    const rect = anchor.getBoundingClientRect();
    dropdown.style.position = 'absolute';
    dropdown.style.top = `${rect.bottom + window.scrollY}px`;
    dropdown.style.left = `${rect.left + window.scrollX}px`;
    for (const s of secenekler) {
        const opt = document.createElement('div');
        opt.textContent = s.metin;
        if (s.baslik) { opt.style.fontWeight = 'bold'; opt.style.background = '#f0f0f0'; opt.style.cursor = 'default'; }
        else opt.onclick = () => { menuKapat(); s.islem(); };
        dropdown.appendChild(opt);
    }
    document.body.appendChild(dropdown);
    aktifDropdown = dropdown;
    setTimeout(() => {
        const kapat = (e) => {
            if (!dropdown.contains(e.target) && !anchor.contains(e.target)) {
                if (aktifDropdown === dropdown) menuKapat();
                document.removeEventListener('click', kapat);
            }
        };
        document.addEventListener('click', kapat);
    }, 10);
}

function menuKapat() {
    if (aktifDropdown) aktifDropdown.remove();
    aktifDropdown = null;
}

function degisiklikIsaretle() {
    tabloyuGoster(vardiyalarGuncel);
    $('kaydetBtn').style.display = 'inline-block';
    mesajGoster('kontrolMesaji', 'uyari', '✏️ Değişiklik yapıldı. Onaylayın.');
}

// ============ BENZİNLİK DÜZENLEME ============
function haftalikIzinTakasi(gun, aday) {
    const mevcutlar = vardiyalarGuncel;
    const v = mevcutlar[gun];
    const eski = haftalikIzinIsmi(v);
    const baslangic = sonBaslangic || new Date(mevcutlar[0].tarih);
    const blok = tarihBlok(v.tarih, baslangic);
    const digerGun = mevcutlar.findIndex((g, i) => i !== gun
        && tarihBlok(g.tarih, baslangic) === blok && haftalikIzinIsimleri(g).includes(aday));
    const ilkVardiya = gundekiVardiya(v, aday);
    const digerVardiya = digerGun < 0 ? null : gundekiVardiya(mevcutlar[digerGun], eski);
    if (!ilkVardiya || !digerVardiya) return 'Bu iki personelin izinleri vardiyalarıyla karşılıklı değiştirilemiyor.';

    const taslak = mevcutlar.map(g => ({
        ...g,
        ...Object.fromEntries(vardiyaTipleri.map(t => [t, [...(g[t] || [])]])),
        haftalikIzinliler: haftalikIzinIsimleri(g),
        ekIzinliler: ekIzinliIsimleri(g),
        izinli: [...(g.izinli || [])]
    }));
    for (const [i, tip, cikan, giren] of [
        [gun, ilkVardiya, aday, eski], [digerGun, digerVardiya, eski, aday]
    ]) {
        const g = taslak[i];
        g[tip] = g[tip].map(n => n === cikan ? giren : n);
        g.haftalikIzinliler = g.haftalikIzinliler.map(n => n === giren ? cikan : n);
        izinlileriGuncelle(g);
    }

    let hata = null;
    vardiyalarGuncel = taslak;
    try {
        for (const [i, tip, izinli] of [[gun, ilkVardiya, aday], [digerGun, digerVardiya, eski]]) {
            hata = vardiyaListesiDogrula(i, tip, taslak[i][tip]);
            if (hata) break;
            const ertesi = gunEkle(new Date(taslak[i].tarih), 1);
            const sonrakiMarket = marketOncekiVardiyalar(marketGununuBul(ertesi))[izinli];
            const sonrakiBenzin = benzinVardiyaHaritasi(benzinlikGununuBul(ertesi))[izinli];
            if ((sonrakiMarket && VARDIYA_SAATLERI[sonrakiMarket][0] === 0)
                || (sonrakiBenzin && VARDIYA_SAATLERI[sonrakiBenzin][0] === 0)) {
                hata = `${izinli} izin dönüşünde 00:00 vardiyasına yazılamaz.`;
                break;
            }
        }
    } finally {
        vardiyalarGuncel = mevcutlar;
    }
    if (hata) return hata;
    for (const i of [gun, digerGun]) {
        taslak[i].yedek = gunlukDinlenmeDurumu(taslak[i]).yedek;
        mevcutlar[i] = taslak[i];
    }
    return null;
}

function benzIzinliEkle(gun, anchor) {
    const v = vardiyalarGuncel[gun];
    const mevcut = haftalikIzinIsmi(v);
    const ekIzinliler = ekIzinliIsimleri(v);
    const digerHaftalik = haftalikIzinIsimleri(v).slice(1);
    const calisan = new Set(gunlukBenzinCalisanlari(v));
    const baslangic = sonBaslangic || new Date(vardiyalarGuncel[0].tarih);
    const blok = tarihBlok(v.tarih, baslangic);
    const adaylar = personeller.map(p => p.isim).filter(n => n !== mevcut && !digerHaftalik.includes(n)
        && !ekIzinliler.includes(n)
        && !izinKontrol(n, v.tarih) && !marketCalismaHaritasi(v.tarih)[n]);
    if (!adaylar.length) { alert("Haftalık izin için uygun personel bulunamadı."); return; }
    menuAc(anchor, adaylar.map(a => ({
        metin: `🔄 ${a} haftalık izinli olsun`,
        islem: () => {
            const digerIzin = vardiyalarGuncel.some((g, i) => i !== gun
                && tarihBlok(g.tarih, baslangic) === blok && haftalikIzinIsimleri(g).includes(a));
            if (calisan.has(a) || digerIzin) {
                const hata = haftalikIzinTakasi(gun, a);
                if (hata) { alert('İzin değiştirilemedi: ' + hata); return; }
            } else if (!haftalikIzinGuncelle(v, a)) {
                alert('İzin değiştirilemedi: uygun personel bulunamadı.');
                return;
            }
            degisiklikIsaretle();
        }
    })));
}

function ekIzinliEkle(gun, anchor) {
    const v = vardiyalarGuncel[gun];
    const tarih = new Date(v.tarih);
    const haftaliklar = haftalikIzinIsimleri(v);
    const ekIzinliler = ekIzinliIsimleri(v);
    const calisan = new Set(gunlukBenzinCalisanlari(v));
    const adaylar = personeller.map(p => p.isim).filter(n =>
        !haftaliklar.includes(n) && !ekIzinliler.includes(n) && !calisan.has(n)
        && !izinKontrol(n, tarih) && !marketCalismaHaritasi(tarih)[n]
    );
    if (!adaylar.length) { alert('Ek izinli yapılabilecek uygun personel bulunamadı.'); return; }
    menuAc(anchor, adaylar.map(isim => ({
        metin: `➕ ${isim} ek izinli olsun`,
        islem: () => {
            v.ekIzinliler = [...ekIzinliler, isim];
            izinlileriGuncelle(v);
            v.yedek = gunlukDinlenmeDurumu(v).yedek;
            degisiklikIsaretle();
        }
    })));
}

function ekIzinliCikar(gun, isim) {
    const v = vardiyalarGuncel[gun];
    v.ekIzinliler = ekIzinliIsimleri(v).filter(n => n !== isim);
    izinlileriGuncelle(v);
    v.yedek = gunlukDinlenmeDurumu(v).yedek;
    degisiklikIsaretle();
}

function benzIzinliCikar(gun, personel) {
    const v = vardiyalarGuncel[gun];
    if ((v.haftalikIzinli || (v.izinli || [])[0]) === personel) {
        alert("Her gün bir haftalık izin korunmalıdır. Başka personeli haftalık izinli seçin.");
    }
}

function benzIzinliDegistir(gun, eski, anchor) {
    benzIzinliEkle(gun, anchor);
}

// Bir vardiyanın yeni listesini kurallara göre doğrular; hata metni ya da null döner.
function vardiyaListesiDogrula(gun, vardiya, yeniListe) {
    const v = vardiyalarGuncel[gun];
    const tarih = new Date(v.tarih);
    const dun = gun > 0 ? vardiyalarGuncel[gun - 1] : null;
    const yarin = vardiyalarGuncel[gun + 1] || null;
    const ekIzinliler = ekIzinliIsimleri(v);
    if (!haftalikIzinCinsiyetleriUygun(haftalikIzinIsimleri(v))) {
        return 'İki kadın aynı gün haftalık izinli olamaz; ikili izinlerden biri erkek olmalıdır.';
    }
    const diger = vardiyaTipleri.filter(t => t !== vardiya).flatMap(t => v[t] || []);
    if (vardiya !== 'sabah' && vardiya !== 'aksam' && yeniListe.length > KAPASITE[vardiya]) {
        return `${saatler[vardiya]} vardiyasında en fazla ${KAPASITE[vardiya]} personel olabilir.`;
    }
    if (new Set(yeniListe).size !== yeniListe.length) return "Aynı kişi birden fazla yazılmış.";
    let kadin = 0;
    for (const n of yeniListe) {
        const p = personelBul(n);
        if (!p) return `${n} sistemde yok!`;
        if (diger.includes(n)) return `${n} aynı gün başka vardiyada çalışıyor.`;
        if (ekIzinliler.includes(n)) return `${n} ek izinli. Önce ek iznini kaldırın.`;
        if (izinKontrol(n, tarih)) return `${n} bu tarihte yıllık izinli.`;
        if (vardiya === 'gece' && oncekiGunIzinDonusuMu(n, tarih,
            dun || benzinlikGununuBul(gunEkle(tarih, -1)),
            marketGununuBul(gunEkle(tarih, -1)))) {
            return `${n} izin dönüşü 00:00-08:00 vardiyasına yazılamaz.`;
        }
        if (!yetkinlikKontrol(n, vardiya) || !kuralKontrol(n, vardiya, tarih)) return `${n} bu vardiyada çalışamaz!`;
        const marketBugun = marketCalismaHaritasi(tarih);
        if (marketBugun[n]) return `${n} bu gün markette çalışıyor.`;
        if (!ortakHaftaVardiyaYapabilir(n, tarih)) return `${n} bu hafta 6 gün çalışmış; haftalık izinini korumak için bu vardiyaya eklenemez.`;
        const dunV = gundekiVardiya(dun, n) || marketCalismaHaritasi(gunEkle(tarih, -1))[n] || null;
        const yarinV = gundekiVardiya(yarin, n) || marketCalismaHaritasi(gunEkle(tarih, 1))[n] || null;
        if (!benzinVardiyaGecisiUygun(dunV, vardiya)) return `${n} dünkü 16:00-00:00 vardiyasından sonra 07:00-15:00 veya 08:00-16:00 vardiyasına yazılamaz.`;
        if (!benzinVardiyaGecisiUygun(vardiya, yarinV)) return `${n} bugünkü 16:00-00:00 vardiyasından sonra yarın 07:00-15:00 veya 08:00-16:00 vardiyasına yazılamaz.`;
        if (!dinlenmeYeterli(dunV, vardiya)) return `${n} dünkü ${dunV} vardiyasından sonra yeterince dinlenemez (en az ${MIN_DINLENME_SAATI} saat).`;
        if (!dinlenmeYeterli(vardiya, yarinV)) return `${n} yarınki ${yarinV} vardiyasından önce yeterince dinlenemez (en az ${MIN_DINLENME_SAATI} saat).`;
        if (p.cinsiyet === 'K') kadin++;
    }
    const kadinSiniri = vardiya === 'aksam' ? MAX_KADIN_AKSAM : MAX_KADIN;
    if (kadin > kadinSiniri) {
        return vardiya === 'aksam'
            ? '16:00-00:00 akşam vardiyasında en fazla bir kadın çalışabilir.'
            : `Bir vardiyada en fazla ${MAX_KADIN} kadın çalışabilir.`;
    }
    const bugunCalisan = new Set([
        ...diger,
        ...yeniListe,
        ...vardiyaTipleri.flatMap(t => t === vardiya ? [] : v[t] || [])
    ]);
    const haftalikIzinAdayi = personeller.some(p => !bugunCalisan.has(p.isim)
        && !ekIzinliler.includes(p.isim)
        && !izinKontrol(p.isim, tarih) && !marketCalismaHaritasi(tarih)[p.isim]);
    if (!haftalikIzinAdayi) return 'Her gün bir haftalık izin için en az bir uygun personel boş kalmalıdır.';
    return null;
}

function vardiyaListesiUygula(gun, vardiya, yeniListe) {
    const hata = vardiyaListesiDogrula(gun, vardiya, yeniListe);
    if (hata) { alert(hata); return; }
    const v = vardiyalarGuncel[gun];
    const eskiListe = v[vardiya];
    const eskiDurum = {
        haftalikIzinli: v.haftalikIzinli,
        ekIzinliler: v.ekIzinliler,
        yedek: v.yedek,
        izinli: v.izinli
    };
    v[vardiya] = yeniListe;
    if (!haftalikIzinGuncelle(v)) {
        v[vardiya] = eskiListe;
        Object.assign(v, eskiDurum);
        alert('Bu düzenleme günlük haftalık izin bırakmadığı için uygulanamadı.');
        return;
    }
    degisiklikIsaretle();
}

function bosAraVardiyayaEkle(gun, vardiya, anchor) {
    const mevcut = vardiyalarGuncel[gun][vardiya] || [];
    const tarih = new Date(vardiyalarGuncel[gun].tarih);
    const digerCalisan = vardiyaTipleri.filter(t => t !== vardiya)
        .flatMap(t => vardiyalarGuncel[gun][t] || []);
    const adaylar = personeller.map(p => p.isim).filter(n =>
        !digerCalisan.includes(n) && !izinKontrol(n, tarih)
        && !marketCalismaHaritasi(tarih)[n]
        && ortakHaftaVardiyaYapabilir(n, tarih)
        && yetkinlikKontrol(n, vardiya) && kuralKontrol(n, vardiya, tarih)
    );
    if (!adaylar.length) {
        alert('Bu ara vardiyaya uygun ve müsait kadın personel bulunamadı.');
        return;
    }
    menuAc(anchor, adaylar.map(isim => ({
        metin: `➕ ${isim} ekle`,
        islem: () => vardiyaListesiUygula(gun, vardiya, [...mevcut, isim])
    })));
}

function acDropdown(span) {
    if (!duzenlemeModu) return;
    const eski = span.dataset.p;
    const td = span.closest('td');
    const gun = parseInt(td.closest('tr').dataset.gun);
    const vardiya = td.dataset.vardiya;
    const mevcut = vardiyalarGuncel[gun][vardiya];
    const tarih = new Date(vardiyalarGuncel[gun].tarih);
    const digerCalisan = vardiyaTipleri.filter(t => t !== vardiya).flatMap(t => vardiyalarGuncel[gun][t] || []);
    const adaylar = personeller.map(p => p.isim)
        .filter(n => !mevcut.includes(n) && !digerCalisan.includes(n) && !izinKontrol(n, tarih)
            && !ekIzinliIsimleri(vardiyalarGuncel[gun]).includes(n)
            && !marketCalismaHaritasi(tarih)[n]
            && ortakHaftaVardiyaYapabilir(n, tarih)
            && yetkinlikKontrol(n, vardiya) && kuralKontrol(n, vardiya, tarih));

    const secenekler = [{ baslik: true, metin: `📋 Mevcut (${mevcut.length} kişi): ${mevcut.join(', ')}` }];
    secenekler.push({
        metin: '✏️ Listeyi Düzenle (virgülle ayır)',
        islem: () => {
            const str = prompt("Personel isimlerini virgülle ayırarak yazın:", mevcut.join(', '));
            if (str === null) return;
            const liste = str.split(',').map(p => p.trim().toLocaleUpperCase('tr-TR')).filter(Boolean);
            vardiyaListesiUygula(gun, vardiya, liste);
        }
    });
    adaylar.forEach(a => secenekler.push({
        metin: `🔁 ${eski} → ${a}`,
        islem: () => vardiyaListesiUygula(gun, vardiya, mevcut.map(n => n === eski ? a : n))
    }));
    adaylar.forEach(a => secenekler.push({
        metin: `➕ ${a} ekle`,
        islem: () => vardiyaListesiUygula(gun, vardiya, [...mevcut, a])
    }));
    secenekler.push({
        metin: `❌ ${eski} çıkar`,
        islem: () => vardiyaListesiUygula(gun, vardiya, mevcut.filter(n => n !== eski))
    });
    menuAc(span, secenekler);
}

// ============ ONAYLAMA, İPTAL, SIFIRLAMA ============
async function degisiklikleriOnayla() {
    hafizayiGuncelle(vardiyalarGuncel);
    originalVardiyalar = kopya(vardiyalarGuncel);
    const saklanacak = vardiyalarGuncel.map(v => ({
        tarih: new Date(v.tarih).toISOString(),
        ...Object.fromEntries(vardiyaTipleri.map(t => [t, [...(v[t] || [])]])),
        haftalikIzinli: v.haftalikIzinli || null,
        haftalikIzinliler: haftalikIzinIsimleri(v),
        ekIzinliler: ekIzinliIsimleri(v),
        yedek: [...(v.yedek || [])],
        izinli: [...new Set([...haftalikIzinIsimleri(v), ...ekIzinliIsimleri(v)])],
        haftasonu: v.haftasonu
    }));
    const takvimBulutta = await takvimKaydet("guzelel_takvim", "takvimler", sonBaslangic, sonGunSayisi, saklanacak);
    const sonBulutta = await sonTakvimKaydet("guzelel_benzinlik_son_kayit", "takvimler", sonBaslangic, sonGunSayisi, saklanacak);
    benzinTaslak = false;
    await veriKaydet();
    duzenlemeModunuKapat();
    istatistikGoster(vardiyalarGuncel);
    mesajGoster('kontrolMesaji', takvimBulutta && sonBulutta && db ? 'basarili' : 'uyari',
        takvimBulutta && sonBulutta && db ? '✅ Değişiklikler onaylandı ve kaydedildi.' : '⚠️ Çizelge bu tarayıcıya kaydedildi, ancak buluta kaydedilemedi.');
}

function duzenlemeModunuAc() {
    if (!vardiyalarGuncel.length) return;
    duzenlemeModu = true;
    $('duzenleBtn').style.display = 'none';
    $('kaydetBtn').style.display = 'inline-block';
    $('iptalBtn').style.display = 'inline-block';
    $('durumText').innerHTML = '✏️ DÜZENLEME MODU – Personel ismine tıklayın';
    $('durumText').style.color = '#e67e22';
    tabloyuGoster(vardiyalarGuncel);
}

function duzenlemeModunuKapat() {
    duzenlemeModu = false;
    menuKapat();
    $('duzenleBtn').style.display = 'inline-block';
    $('kaydetBtn').style.display = 'none';
    $('iptalBtn').style.display = 'none';
    $('durumText').innerHTML = '📋 Görüntüleme Modu';
    $('durumText').style.color = '#1e466e';
    tabloyuGoster(vardiyalarGuncel);
}

function degisiklikleriIptal() {
    if (originalVardiyalar) {
        vardiyalarGuncel = kopya(originalVardiyalar).map(v => ({ ...v, tarih: new Date(v.tarih) }));
    }
    duzenlemeModunuKapat();
    istatistikGoster(vardiyalarGuncel);
    mesajGoster('kontrolMesaji', 'uyari', '🔄 İptal edildi, son onaylanmış duruma dönüldü.');
}

async function sifirlaTumDegisiklikler() {
    if (!confirm("Kayıtlı takvim silinecek ve vardiyalar yeniden oluşturulacak. Emin misiniz?")) return;
    const { gunSayisi, baslangic } = sonBaslangic && sonGunSayisi
        ? { gunSayisi: sonGunSayisi, baslangic: sonBaslangic } : benzinlikParametreleri();
    await takvimSil("guzelel_takvim", "takvimler", baslangic, gunSayisi);
    const bulutta = await sonTakvimKaydet("guzelel_benzinlik_son_kayit", "takvimler", baslangic, gunSayisi, null);
    await takvimOlustur(true);
    if (!bulutta) alert('Sıfırlama buluta kaydedilemedi; başka cihazlarda eski kayıt görünebilir.');
}

function istatistikGoster(vardiyalar) {
    const alan = $('istatistikAlan');
    if (!Array.isArray(vardiyalar) || !vardiyalar.length) { alan.style.display = 'none'; return; }
    const tarihler = vardiyalar.map(v => new Date(v.tarih));
    const marketYuk = marketYukunuHesapla(personeller.map(p => p.isim), tarihler);
    const calisma = {};
    personeller.forEach(p => calisma[p.isim] = {
        gece: 0, araSabah: 0, sabah: 0, araAksam: 0, aksam: 0,
        benzinlikSaat: 0, marketSaat: marketYuk[p.isim].toplamSaat,
        geceSaat: marketYuk[p.isim].geceSaat, haftaSonuSaat: marketYuk[p.isim].haftaSonuSaat,
        haftalikIzin: 0, ekIzin: 0
    });
    for (const v of vardiyalar) {
        for (const tip of vardiyaTipleri) {
            for (const p of (v[tip] || [])) {
                if (!calisma[p]) continue;
                calisma[p][tip]++;
                calisma[p].benzinlikSaat += vardiyaSuresi(tip);
                if (v.haftasonu) calisma[p].haftaSonuSaat += vardiyaSuresi(tip);
                if (tip === 'gece') calisma[p].geceSaat += vardiyaSuresi(tip);
            }
        }
        for (const isim of haftalikIzinIsimleri(v)) {
            if (calisma[isim]) calisma[isim].haftalikIzin++;
        }
        for (const isim of ekIzinliIsimleri(v)) {
            if (calisma[isim]) calisma[isim].ekIzin++;
        }
    }
    const adalet = adaletOzeti(vardiyalar);
    let html = `<h3>📊 PERSONEL ÇALIŞMA İSTATİSTİKLERİ (${vardiyalar.length} Gün)</h3>
        <div class="basarili" style="margin-bottom:12px">⚖️ Adalet skoru (günlük ortalama): <strong>${adalet.skor}/100</strong> — Benzinlik + market toplam saat farkı: ${adalet.toplamFark} saat | Hafta sonu saat farkı: ${adalet.hsFark} | Gece saat farkı: ${adalet.geceFark} | Haftalık izin sayısı farkı: ${adalet.izinFark}</div>
        <div class="istatistik-grid">`;
    for (const [isim, d] of Object.entries(calisma)) {
        const cins = personelBul(isim)?.cinsiyet;
        const toplamSaat = d.benzinlikSaat + d.marketSaat;
        html += `<div style="background:white; border-radius:16px; padding:12px; border-left:5px solid ${cins === 'E' ? '#2980b9' : '#e84393'}">
            <strong>${cins === 'E' ? '👨' : '👩'} ${esc(isim)}</strong><br>
            🌙 Gece: ${d.gece} | 👩 07–15: ${d.araSabah} | ☀️ Sabah: ${d.sabah} | 👩 15–23: ${d.araAksam} | 🌆 Akşam: ${d.aksam}<br>
            ⛽ Benzinlik: ${d.benzinlikSaat} saat | 🏪 Market: ${d.marketSaat} saat | 📊 Toplam: ${toplamSaat} saat<br>
            🌙 Gece yükü: ${d.geceSaat} saat | 🏖️ Haftalık izin: ${d.haftalikIzin} gün | Ek izin: ${d.ekIzin} gün | Hafta sonu: ${d.haftaSonuSaat} saat
        </div>`;
    }
    alan.innerHTML = html + `</div>`;
    alan.style.display = 'block';
}

// ============ CRUD (Benzinlik) ============
const YETKINLIK_ADLARI = {
    hepsi: 'Tüm Vardiyalar', sabah_aksam: 'Sabah+Akşam', sadece_sabah: 'Sadece Sabah',
    sadece_aksam: 'Sadece Akşam', sadece_gece: 'Sadece Gece'
};

function personelListesiniGoster() {
    $('personelListesi').innerHTML = personeller.map((p, idx) => `
        <div class="personel-card ${p.cinsiyet === 'E' ? 'erkek' : 'kadin'}">
            <strong>${esc(p.isim)}</strong>
            <select aria-label="${esc(p.isim)} çalışma durumu" onchange="personelOzellikGuncelle(${idx}, 'aktif', this.value)">
                <option value="aktif" ${personelAktifMi(p) ? 'selected' : ''}>Aktif</option>
                <option value="pasif" ${personelAktifMi(p) ? '' : 'selected'}>Pasif</option>
            </select>
            <select aria-label="${esc(p.isim)} cinsiyet" onchange="personelOzellikGuncelle(${idx}, 'cinsiyet', this.value)">
                <option value="E" ${p.cinsiyet === 'E' ? 'selected' : ''}>Erkek</option>
                <option value="K" ${p.cinsiyet === 'K' ? 'selected' : ''}>Kadın</option>
            </select>
            <select aria-label="${esc(p.isim)} benzinlik yetkinliği" onchange="personelOzellikGuncelle(${idx}, 'yetkinlik', this.value)">
                ${Object.entries(YETKINLIK_ADLARI).map(([v, ad]) => `<option value="${v}" ${p.yetkinlik === v ? 'selected' : ''}>${esc(ad)}</option>`).join('')}
            </select>
            <select aria-label="${esc(p.isim)} Joker uygunluğu" onchange="personelOzellikGuncelle(${idx}, 'joker', this.value)">
                <option value="hayir" ${personelJokerMi(p) ? '' : 'selected'}>Joker: Hayır</option>
                <option value="evet" ${personelJokerMi(p) ? 'selected' : ''}>Joker: Evet</option>
            </select>
            <select aria-label="${esc(p.isim)} Joker market yetkinliği" ${personelJokerMi(p) ? '' : 'disabled'} onchange="personelOzellikGuncelle(${idx}, 'marketYetkinlik', this.value)">
                <option value="ikisi_de" ${(p.marketYetkinlik || 'ikisi_de') === 'ikisi_de' ? 'selected' : ''}>Market: Gece+Gündüz</option>
                <option value="sadece_gece" ${p.marketYetkinlik === 'sadece_gece' ? 'selected' : ''}>Market: Sadece Gece</option>
                <option value="sadece_gunduz" ${p.marketYetkinlik === 'sadece_gunduz' ? 'selected' : ''}>Market: Sadece Gündüz</option>
            </select>
            <button onclick="personelSil(${idx})">✖</button>
        </div>`).join('');
    const secenekler = '<option value="">Personel seçin</option>' + personeller.map(p => `<option value="${esc(p.isim)}">${esc(p.isim)} (${p.cinsiyet === 'E' ? 'Erkek' : 'Kadın'})</option>`).join('');
    $('izinPersonel').innerHTML = secenekler;
    $('kuralPersonel').innerHTML = secenekler;
}

function izinListesiniGoster() {
    const c = $('izinListesi');
    if (!izinler.length) { c.innerHTML = '<span style="color:#64748b;">Henüz izin yok</span>'; return; }
    c.innerHTML = izinler.map((iz, idx) => `<div class="izin-item"><span><strong>${esc(iz.personel)}</strong> | ${tarihCoz(iz.baslangic).toLocaleDateString('tr-TR')} - ${tarihCoz(iz.bitis).toLocaleDateString('tr-TR')}</span><button onclick="izinSil(${idx})">🗑️</button></div>`).join('');
}

function kuralListesiniGoster() {
    const c = $('kuralListesi');
    if (!kurallar.length) { c.innerHTML = '<span style="color:#64748b;">Henüz kural yok</span>'; return; }
    c.innerHTML = kurallar.map((k, idx) => {
        const aciklama = `[${k.tip === 'genel' ? 'Genel' : esc(k.personel)}] ${k.kural.replace(/_/g, ' ')}`;
        return `<div class="izin-item"><span><strong>${aciklama}</strong></span><button onclick="kuralSil(${idx})">🗑️</button></div>`;
    }).join('');
}

async function verisiDegisti() {
    await veriKaydet();
    if (vardiyalarGuncel.length) {
        mesajGoster('kontrolMesaji', 'uyari', '⚠️ Personel, izin veya kurallar değişti. Mevcut çizelge korundu; değişiklikleri uygulamak için çizelgeyi düzenleyin veya yeniden oluşturun.');
    }
}

window.personelSil = async (idx) => {
    if (!confirm(`${personeller[idx].isim} silinsin mi?`)) return;
    const isim = personeller[idx].isim;
    personeller.splice(idx, 1);
    izinler = izinler.filter(i => i.personel !== isim);
    kurallar = kurallar.filter(k => k.personel !== isim);
    vardiyaHafizasi = [];
    personelListesiniGoster(); izinListesiniGoster(); kuralListesiniGoster();
    await verisiDegisti();
};
window.izinSil = async (idx) => {
    izinler.splice(idx, 1);
    izinListesiniGoster();
    await verisiDegisti();
};
window.kuralSil = async (idx) => {
    kurallar.splice(idx, 1);
    kuralListesiniGoster();
    await verisiDegisti();
};

async function personelEkle() {
    const isim = $('yeniIsim').value.trim().toLocaleUpperCase('tr-TR');
    if (!isim) { alert("Personel adı girin"); return; }
    if (personeller.some(p => p.isim === isim)) { alert("Bu personel zaten var"); return; }
    personeller.push({
        isim, cinsiyet: $('yeniCinsiyet').value, yetkinlik: $('yeniYetkinlik').value,
        aktif: $('yeniDurum').value !== 'pasif', joker: false, marketGorevli: false, marketYetkinlik: 'ikisi_de'
    });
    $('yeniIsim').value = '';
    personelListesiniGoster();
    await verisiDegisti();
}

window.personelOzellikGuncelle = async (idx, alan, deger) => {
    const izinliDegerler = {
        aktif: ['aktif', 'pasif'],
        cinsiyet: ['E', 'K'],
        yetkinlik: Object.keys(YETKINLIK_ADLARI),
        marketGorevli: ['evet', 'hayir'],
        joker: ['evet', 'hayir'],
        marketYetkinlik: ['ikisi_de', 'sadece_gece', 'sadece_gunduz']
    };
    if (!personeller[idx] || !izinliDegerler[alan]?.includes(deger)) {
        alert('Personel özelliği güncellenemedi: geçersiz seçim.');
        return;
    }
    if (alan === 'joker' || alan === 'marketGorevli') {
        personeller[idx].joker = deger === 'evet';
        personeller[idx].marketGorevli = deger === 'evet';
    } else {
        personeller[idx][alan] = alan === 'aktif' ? deger === 'aktif' : deger;
    }
    personelListesiniGoster();
    await verisiDegisti();
    if (marketVardiyalarGuncel.length) {
        mesajGoster('marketKontrolMesaji', 'uyari', '⚠️ Benzinlik personel özellikleri değişti. Mevcut market çizelgesi korundu; yeni uygunluğu ortak vardiya oluştururken kullanın.');
    }
};

async function izinEkle() {
    const per = $('izinPersonel').value, bas = $('izinBaslangic').value, bit = $('izinBitis').value;
    if (!per || !bas || !bit) { alert("Tüm alanları doldurun"); return; }
    if (bit < bas) { alert("Bitiş tarihi başlangıçtan önce olamaz"); return; }
    izinler.push({ personel: per, baslangic: bas, bitis: bit });
    izinListesiniGoster();
    $('izinPersonel').value = ''; $('izinBaslangic').value = ''; $('izinBitis').value = '';
    await verisiDegisti();
}

async function kuralEkle() {
    const tip = $('kuralTipi').value, personel = $('kuralPersonel').value, kural = $('kuralAdi').value;
    if (tip === 'personel' && !personel) { alert("Personel seçin"); return; }
    const p = tip === 'personel' ? personel : null;
    if (kurallar.some(k => k.tip === tip && k.personel === p && k.kural === kural)) { alert("Bu kural zaten var"); return; }
    kurallar.push({ tip, personel: p, kural });
    kuralListesiniGoster();
    await verisiDegisti();
}

function excelIndir() {
    if (!vardiyalarGuncel.length) { alert("Önce benzinlik takvimi oluşturun"); return; }
    const data = [
        ['GÜZELEL PETROL A.Ş. VARDİYA ÇİZELGESİ'],
        [`Tarih: ${new Date().toLocaleString('tr-TR')}`],
        [],
        ['TARİH', ...vardiyaTipleri.map(t => `${saatler[t]} ${t === 'araSabah' || t === 'araAksam' ? 'ARA' : t.toLocaleUpperCase('tr-TR')}`),
            'HAFTALIK İZİN', 'EK İZİNLİLER', 'YEDEK', 'YILLIK İZİN']
    ];
    for (const v of vardiyalarGuncel) {
        const t = new Date(v.tarih);
        const dinlenme = gunlukDinlenmeDurumu(v);
        data.push([`${t.toLocaleDateString('tr-TR')} ${GUN_ADLARI[t.getDay()]}`,
            ...vardiyaTipleri.map(tip => (v[tip] || []).join(', ')),
            dinlenme.haftalikIzinliler.join(', '), dinlenme.ekIzinliler.join(', '),
            dinlenme.yedek.join(', '), dinlenme.yillik.join(', ')
        ]);
    }
    const ws = XLSX.utils.aoa_to_sheet(data);
    ws['!cols'] = [{ wch: 28 }, ...vardiyaTipleri.map(() => ({ wch: 24 })),
        { wch: 22 }, { wch: 30 }, { wch: 30 }, { wch: 30 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Benzinlik");
    const tarihler = vardiyalarGuncel.map(v => new Date(v.tarih));
    const marketYuk = marketYukunuHesapla(personeller.map(p => p.isim), tarihler);
    const rapor = [['PERSONEL', 'BENZİNLİK SAATİ', 'MARKET SAATİ', 'TOPLAM SAAT',
        'GECE SAATİ', 'HAFTA SONU SAATİ', 'HAFTALIK İZİN GÜNÜ', 'EK İZİN GÜNÜ']];
    for (const p of personeller) {
        let benzinlikSaat = 0, geceSaat = marketYuk[p.isim].geceSaat, ekIzin = 0;
        let haftaSonuSaat = marketYuk[p.isim].haftaSonuSaat, haftalikIzin = 0;
        for (const v of vardiyalarGuncel) {
            for (const tip of vardiyaTipleri) {
                if (!(v[tip] || []).includes(p.isim)) continue;
                const saat = vardiyaSuresi(tip);
                benzinlikSaat += saat;
                if (tip === 'gece') geceSaat += saat;
                if (v.haftasonu) haftaSonuSaat += saat;
            }
            if (haftalikIzinIsimleri(v).includes(p.isim)) haftalikIzin++;
            if (ekIzinliIsimleri(v).includes(p.isim)) ekIzin++;
        }
        rapor.push([p.isim, benzinlikSaat, marketYuk[p.isim].toplamSaat,
            benzinlikSaat + marketYuk[p.isim].toplamSaat, geceSaat, haftaSonuSaat, haftalikIzin, ekIzin]);
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rapor), 'Adalet');
    XLSX.writeFile(wb, `GUZELEL_Benzinlik_${tarihAnahtar(new Date())}.xlsx`);
}

async function whatsappPaylas() {
    const benzinTablo = document.querySelector('#tabloAlan table');
    const marketTablo = document.querySelector('#marketTabloAlan table');
    if (!benzinTablo || !marketTablo || !vardiyalarGuncel.length || !marketVardiyalarGuncel.length) {
        alert('WhatsApp için önce benzinlik ve market vardiyalarını birlikte oluşturun veya açın.');
        return;
    }
    if (vardiyalarGuncel.length !== marketVardiyalarGuncel.length
        || vardiyalarGuncel.some((v, i) => tarihAnahtar(v.tarih) !== tarihAnahtar(marketVardiyalarGuncel[i].tarih))) {
        alert('Benzinlik ve market çizelgelerinin tarihleri farklı. Paylaşmadan önce aynı dönemi birlikte açın.');
        return;
    }
    try {
        const tabloResimleri = [];
        for (const tablo of [benzinTablo, marketTablo]) {
            const genislik = Math.max(tablo.scrollWidth, tablo.offsetWidth);
            const resim = await html2canvas(tablo, {
                scale: 2, backgroundColor: '#fff', width: genislik,
                windowWidth: Math.max(window.innerWidth, genislik + 100),
                ignoreElements: el => el.tagName === 'BUTTON',
                onclone: (belge, kopya) => {
                    for (const alan of belge.querySelectorAll('#tabloAlan, #marketTabloAlan')) {
                        alan.style.overflow = 'visible';
                        alan.scrollLeft = 0;
                    }
                    kopya.style.width = `${genislik}px`;
                    kopya.style.minWidth = '0';
                    kopya.style.maxWidth = 'none';
                }
            });
            if (!resim.width || !resim.height) throw new Error('Çizelge resmi boş.');
            tabloResimleri.push(resim);
        }
        const genislik = Math.max(...tabloResimleri.map(resim => resim.width));
        const yukseklikler = tabloResimleri.map(resim => Math.ceil(resim.height * genislik / resim.width));
        const canvas = document.createElement('canvas');
        const bosluk = 48, baslikYuksekligi = 72;
        canvas.width = genislik + bosluk * 2;
        canvas.height = yukseklikler[0] + yukseklikler[1] + baslikYuksekligi * 2 + bosluk * 3;
        const cizim = canvas.getContext('2d');
        if (!cizim) throw new Error('Resim oluşturulamadı.');
        cizim.fillStyle = '#fff';
        cizim.fillRect(0, 0, canvas.width, canvas.height);
        cizim.fillStyle = '#1e466e';
        cizim.font = 'bold 36px sans-serif';
        cizim.fillText('BENZİNLİK VARDİYASI', bosluk, bosluk + 36);
        cizim.drawImage(tabloResimleri[0], bosluk, bosluk + baslikYuksekligi, genislik, yukseklikler[0]);
        const marketY = bosluk * 2 + baslikYuksekligi + yukseklikler[0];
        cizim.fillText('MARKET VARDİYASI', bosluk, marketY + 36);
        cizim.drawImage(tabloResimleri[1], bosluk, marketY + baslikYuksekligi, genislik, yukseklikler[1]);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Resim dosyası oluşturulamadı.');
        const a = document.createElement('a');
        a.download = 'benzinlik_market_vardiya.png';
        a.href = URL.createObjectURL(blob);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        alert("Benzinlik ve market vardiyaları tek resim olarak indirildi. WhatsApp'ta bu resmi seçip gönderebilirsiniz.");
        window.open('https://web.whatsapp.com/', '_blank');
    } catch (e) {
        console.error('WhatsApp vardiya resmi oluşturulamadı', e);
        alert('Vardiya resmi oluşturulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.');
    }
}

function yazdirmaOlceginiAyarla() {
    const container = document.querySelector('.container');
    if (!container) return;
    container.style.removeProperty('--print-zoom');
    const printStyles = [...document.styleSheets].flatMap(sheet => {
        try {
            return [...sheet.cssRules]
                .filter(rule => rule instanceof CSSMediaRule && rule.conditionText === 'print')
                .flatMap(rule => [...rule.cssRules].filter(child => !(child instanceof CSSPageRule)).map(child => child.cssText));
        } catch (e) {
            console.error('Yazdırma stili okunamadı', e);
            return [];
        }
    });
    if (!printStyles.length) {
        console.error('Yazdırma stili bulunamadı; varsayılan baskı ölçeği kullanılıyor.');
        return;
    }
    const temporaryStyle = document.createElement('style');
    temporaryStyle.textContent = printStyles.join('\n') + '\n.container { width: 1076px !important; }';
    document.head.appendChild(temporaryStyle);
    try {
        const naturalSize = container.getBoundingClientRect();
        const usableHeight = 724;
        const olcek = Math.min(1, usableHeight / naturalSize.height);
        container.style.setProperty('--print-zoom', olcek.toFixed(3));
    } finally {
        temporaryStyle.remove();
    }
}

// ============ MARKET VARDİYASI ============
// Dinlenme kuralı: 00:00'da biten (akşam / 12 saatlik gündüz) personel hemen ardından gece çalışamaz.
function permutasyonlar(a) {
    if (a.length <= 1) return [a];
    return a.flatMap((x, i) => permutasyonlar([...a.slice(0, i), ...a.slice(i + 1)]).map(r => [x, ...r]));
}

function kombinasyonlar(liste, adet) {
    if (adet === 0) return [[]];
    if (liste.length < adet) return [];
    return liste.flatMap((x, i) => kombinasyonlar(liste.slice(i + 1), adet - 1).map(kalan => [x, ...kalan]));
}

function marketYetkin(p, slot) {
    if (p.yetkinlik === 'ikisi_de') return true;
    return slot === 'gece' ? p.yetkinlik === 'sadece_gece' : p.yetkinlik === 'sadece_gunduz';
}

function marketIzinDonusuYetkin(p, slot, izinDonusu) {
    return marketYetkin(p, slot) || (slot === 'gunduz' && izinDonusu
        && !p.gecici && !p.odunc && p.yetkinlik === 'sadece_gece' && p.izinDonusuGunduz === true);
}

function tarihBlok(tarih, baslangic) {
    return Math.floor((tarihSirasi(tarih) - tarihSirasi(baslangic)) / 7);
}

function tarihSirasi(deger) {
    const t = new Date(deger);
    return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) / 86400000;
}

function ortakCalismaGunuSayisi(isim, tarih, baslangic = marketSonBaslangic || sonBaslangic || tarih) {
    const blok = tarihBlok(tarih, baslangic);
    const calisilan = new Set();
    for (const v of vardiyalarGuncel) {
        if (tarihBlok(v.tarih, baslangic) === blok && gunlukBenzinCalisanlari(v).includes(isim)) {
            calisilan.add(tarihAnahtar(v.tarih));
        }
    }
    for (const v of marketVardiyalarGuncel) {
        if (tarihBlok(v.tarih, baslangic) === blok && marketOncekiVardiyalar(v)[isim]) {
            calisilan.add(tarihAnahtar(v.tarih));
        }
    }
    return calisilan.size;
}

function ortakCalismaSaatleri(isim, tarih, baslangic = marketSonBaslangic || sonBaslangic || tarih) {
    const blok = tarihBlok(tarih, baslangic);
    let saat = 0;
    for (const v of vardiyalarGuncel) {
        if (tarihBlok(v.tarih, baslangic) !== blok) continue;
        for (const tip of vardiyaTipleri) if ((v[tip] || []).includes(isim)) saat += vardiyaSuresi(tip);
    }
    for (const v of marketVardiyalarGuncel) {
        if (tarihBlok(v.tarih, baslangic) !== blok) continue;
        const vardiya = marketOncekiVardiyalar(v)[isim];
        if (vardiya) saat += vardiyaSuresi(vardiya);
    }
    return saat;
}

function ortakHaftaVardiyaYapabilir(isim, tarih) {
    const zatenCalisiyor = vardiyalarGuncel.some(v => tarihAnahtar(v.tarih) === tarihAnahtar(tarih)
        && gunlukBenzinCalisanlari(v).includes(isim))
        || !!marketCalismaHaritasi(tarih)[isim];
    return ortakCalismaGunuSayisi(isim, tarih) + (zatenCalisiyor ? 0 : 1) <= 6;
}

function ortakOduncGunleriniOlustur(gunSayisi, baslangic, adaySirasi) {
    const adaylar = personeller.filter(p => personelJokerMi(p)
        && !marketPersoneller.some(m => m.isim === p.isim)
        && (marketYetkin({ yetkinlik: p.marketYetkinlik || 'ikisi_de' }, 'gece')
            || marketYetkin({ yetkinlik: p.marketYetkinlik || 'ikisi_de' }, 'gunduz')))
        .sort((a, b) => adaySirasi.indexOf(a.isim) - adaySirasi.indexOf(b.isim));
    const siradaki = {};
    const haftalikAtamalar = {};
    const plan = {};
    for (const v of marketVardiyalarGuncel) {
        const ofset = tarihSirasi(v.tarih) - tarihSirasi(baslangic);
        if (ofset < 0 || ofset >= gunSayisi || v.tip !== 'izin_gunu') continue;
        const tarih = new Date(v.tarih);
        const hafta = Math.floor(ofset / 7);
        const sayac = haftalikAtamalar[hafta] || (haftalikAtamalar[hafta] = {});
        const uygunlar = adaylar.filter(p => !izinKontrol(p.isim, tarih)
            && (sayac[p.isim] || 0) < 6);
        if (!uygunlar.length) continue;
        const sira = siradaki[hafta] || 0;
        const aday = uygunlar[sira % uygunlar.length];
        plan[tarihAnahtar(tarih)] = aday.isim;
        siradaki[hafta] = sira + 1;
        sayac[aday.isim] = (sayac[aday.isim] || 0) + 1;
    }
    return plan;
}

function ortakOduncPlanlariniOlustur(gunSayisi, baslangic) {
    const adaylar = personeller.filter(p => personelJokerMi(p)
        && !marketPersoneller.some(m => m.isim === p.isim)
        && (marketYetkin({ yetkinlik: p.marketYetkinlik || 'ikisi_de' }, 'gece')
            || marketYetkin({ yetkinlik: p.marketYetkinlik || 'ikisi_de' }, 'gunduz')))
        .map(p => p.isim);
    if (!adaylar.length) return [{}];

    const siralamalar = [];
    const siraAnahtarlari = new Set();
    const siraEkle = (sira) => {
        const anahtar = JSON.stringify(sira);
        if (!siraAnahtarlari.has(anahtar) && siralamalar.length < 8) {
            siraAnahtarlari.add(anahtar);
            siralamalar.push(sira);
        }
    };
    const tersAdaylar = adaylar.slice().reverse();
    for (let baslangic = 0; baslangic < adaylar.length && siralamalar.length < 8; baslangic++) {
        siraEkle([...adaylar.slice(baslangic), ...adaylar.slice(0, baslangic)]);
        siraEkle([...tersAdaylar.slice(baslangic), ...tersAdaylar.slice(0, baslangic)]);
    }
    const permute = (sabit, kalan) => {
        if (siralamalar.length >= 8) return;
        if (!kalan.length) { siraEkle(sabit); return; }
        for (let i = 0; i < kalan.length && siralamalar.length < 8; i++) {
            permute([...sabit, kalan[i]], [...kalan.slice(0, i), ...kalan.slice(i + 1)]);
        }
    };
    if (siralamalar.length < 8) permute([], adaylar);
    const planlar = siralamalar.map(sira => ortakOduncGunleriniOlustur(gunSayisi, baslangic, sira));
    const gorulen = new Set();
    return planlar.filter(plan => {
        const anahtar = JSON.stringify(plan);
        if (gorulen.has(anahtar)) return false;
        gorulen.add(anahtar);
        return true;
    });
}

function marketSayac() {
    const s = {};
    marketPersoneller.forEach(p => s[p.isim] = { saat: 0, geceSaat: 0 });
    return s;
}

// Önceki günün vardiya anahtarları ({isim: 'aksam8' | 'gunduz12' ...})
function marketOncekiVardiyalar(v) {
    const o = {};
    if (!v) return o;
    if (v.tip === "izin_gunu") {
        if (v.gecePersonel) o[v.gecePersonel.isim] = 'gece12';
        if (v.gunduzPersonel) o[v.gunduzPersonel.isim] = 'gunduz12';
    } else {
        for (const k of ['gece8', 'sabah8', 'aksam8']) if (v[k]?.[0]) o[v[k][0].isim] = k;
    }
    return o;
}

function marketOncekiDonemVardiyasiBul(baslangic) {
    if (oncekiDonemSiniri?.tarih === tarihAnahtar(gunEkle(baslangic, -1))) {
        return {
            ...benzinVardiyaHaritasi(oncekiDonemSiniri.benzin),
            ...marketOncekiVardiyalar(oncekiDonemSiniri.market)
        };
    }
    const oncekiTarih = tarihAnahtar(gunEkle(baslangic, -1));
    const bellekte = marketVardiyalarGuncel.find(v => tarihAnahtar(v.tarih) === oncekiTarih);
    if (bellekte) return marketOncekiVardiyalar(bellekte);
    if (typeof localStorage === 'undefined') return {};

    const donemler = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const anahtar = localStorage.key(i);
            const eslesme = /^guzelel_market_takvim_(\d{4}-\d{2}-\d{2})_(\d+)$/.exec(anahtar || '');
            if (!eslesme) continue;
            const baslangicTarihi = tarihCoz(eslesme[1]);
            const gunSayisi = Number(eslesme[2]) * 7;
            const gunOfseti = tarihSirasi(tarihCoz(oncekiTarih)) - tarihSirasi(baslangicTarihi);
            if (gunOfseti < 0 || gunOfseti >= gunSayisi) continue;
            donemler.push({ anahtar, baslangic: eslesme[1] });
        }
    } catch (e) {
        console.error('Önceki market dönemi okunamadı', e);
        return {};
    }

    donemler.sort((a, b) => b.baslangic.localeCompare(a.baslangic));
    for (const donem of donemler) {
        const kayit = yerelOku(donem.anahtar);
        if (!Array.isArray(kayit)) continue;
        const normalize = marketNormalize(kayit);
        const oncekiGun = normalize?.find(v => tarihAnahtar(v.tarih) === oncekiTarih);
        if (oncekiGun) return marketOncekiVardiyalar(oncekiGun);
    }
    return {};
}

function marketIzinliler(v) {
    if (!v) return [];
    if (Array.isArray(v.izinliler)) return v.izinliler.filter(Boolean);
    return [v.izinli, ...(Array.isArray(v.ekIzinliler) ? v.ekIzinliler : [])].filter(Boolean);
}

function marketIzinlileriYaz(v, izinliler) {
    const benzersiz = [...new Map(izinliler.filter(Boolean).map(p => [p.isim, p])).values()];
    v.izinli = benzersiz[0] || null;
    v.ekIzinliler = benzersiz.slice(1);
    return v;
}

function marketIzinGunSayisi(izinGunleri, gun) {
    return Object.values(izinGunleri).filter(deger => deger === gun).length;
}

function marketKalici() { return marketPersoneller.filter(p => !p.gecici); }

function marketIzinTercihi(p) {
    return Number.isInteger(p.izinTercihi) && p.izinTercihi >= 0 && p.izinTercihi <= 6
        ? p.izinTercihi : null;
}

function marketIzinGunleriniUygula(izinGunleri = {}) {
    marketKalici().forEach(p => {
        if (Number.isInteger(izinGunleri[p.isim])) p.izinGunu = izinGunleri[p.isim];
    });
}

function marketIzinDestekPuani(gun, haftaSayisi, baslangic) {
    let puan = 0;
    for (let i = 0; i < haftaSayisi * 7; i++) {
        const tarih = gunEkle(baslangic, i);
        if (tarih.getDay() !== gun) continue;
        const gecici = marketPersoneller.filter(p => geciciMusait(p, tarih) && !izinKontrol(p.isim, tarih)).length;
        const oduncAdayi = personeller.filter(p => personelJokerMi(p)
            && !marketPersoneller.some(m => m.isim === p.isim)
            && !izinKontrol(p.isim, tarih)
            && (marketYetkin({ yetkinlik: p.marketYetkinlik || 'ikisi_de' }, 'gece')
                || marketYetkin({ yetkinlik: p.marketYetkinlik || 'ikisi_de' }, 'gunduz'))).length;
        const destek = gecici + oduncAdayi;
        puan += destek >= 2 ? 200 : destek === 1 ? 10 : 0;
    }
    return puan;
}

function marketIzinPlanlariniSec(kalici, haftaSayisi, baslangic) {
    const sonuc = {};
    for (const p of kalici) {
        const tercih = marketIzinTercihi(p);
        if (tercih === null) continue;
        if (marketIzinGunSayisi(sonuc, tercih) >= 2) {
            return { hata: 'Aynı gün markette en fazla iki kalıcı personel izinli olabilir.' };
        }
        sonuc[p.isim] = tercih;
    }

    const otomatikler = kalici.filter(p => marketIzinTercihi(p) === null);
    const siralama = [1, 2, 3, 4, 5, 6, 0];
    const planlar = [];
    const ata = (indeks, gunSayilari, puan) => {
        if (indeks === otomatikler.length) {
            planlar.push({ izinGunleri: { ...sonuc }, puan });
            return;
        }
        const personel = otomatikler[indeks];
        const adaylar = siralama.filter(gun => (gunSayilari.get(gun) || 0) === 0)
            .sort((a, b) => marketIzinDestekPuani(b, haftaSayisi, baslangic)
                - marketIzinDestekPuani(a, haftaSayisi, baslangic)
                || siralama.indexOf(a) - siralama.indexOf(b));
        for (const gun of adaylar) {
            sonuc[personel.isim] = gun;
            gunSayilari.set(gun, (gunSayilari.get(gun) || 0) + 1);
            ata(indeks + 1, gunSayilari, puan + marketIzinDestekPuani(gun, haftaSayisi, baslangic));
            const kalan = gunSayilari.get(gun) - 1;
            if (kalan) gunSayilari.set(gun, kalan);
            else gunSayilari.delete(gun);
            delete sonuc[personel.isim];
        }
    };
    const sabitGunSayilari = new Map();
    Object.values(sonuc).forEach(gun => sabitGunSayilari.set(gun, (sabitGunSayilari.get(gun) || 0) + 1));
    ata(0, sabitGunSayilari, 0);
    planlar.sort((a, b) => b.puan - a.puan);
    return { planlar: planlar.map(p => p.izinGunleri) };
}

function marketIzinGunleriniSec(kalici, haftaSayisi, baslangic) {
    const sonuc = marketIzinPlanlariniSec(kalici, haftaSayisi, baslangic);
    return sonuc.hata ? sonuc : { izinGunleri: sonuc.planlar[0] };
}

async function marketIzinTercihiGuncelle(indeks, deger) {
    const personel = marketPersoneller[indeks];
    if (!personel || personel.gecici) return;
    const tercih = deger === 'otomatik' ? null : Number(deger);
    if (tercih !== null && (!Number.isInteger(tercih) || tercih < 0 || tercih > 6)) return;
    if (tercih !== null && marketKalici().filter((p, i) => i !== indeks
        && marketIzinTercihi(p) === tercih).length >= 2) {
        alert('Aynı gün markette en fazla iki kalıcı personel izinli olabilir.');
        marketPersonelListesiniGoster();
        return;
    }
    personel.izinTercihi = tercih;
    marketPersonelListesiniGoster();
    await veriKaydet();
    await marketKadroDegisinceYenile();
}
window.marketIzinTercihiGuncelle = marketIzinTercihiGuncelle;

async function marketIzinDonusuGunduzGuncelle(indeks, deger) {
    const personel = marketPersoneller[indeks];
    if (!personel || personel.gecici || personel.yetkinlik !== 'sadece_gece') return;
    personel.izinDonusuGunduz = deger === 'evet';
    marketPersonelListesiniGoster();
    await veriKaydet();
    await marketKadroDegisinceYenile();
}
window.marketIzinDonusuGunduzGuncelle = marketIzinDonusuGunduzGuncelle;

function geciciMusait(p, tarih) {
    const t = tarihAnahtar(tarih);
    return !!p.gecici && t >= p.baslangic && t <= p.bitis;
}

// O gün çalışacak kadro: izinli olmayan kalıcılar; 3 kişiye tamamlanamazsa müsait geçiciler eklenir.
function marketGunCalisanlari(tarih, izinliIsimleri, sayac, haftaCalismaGunleri = {}) {
    const izinliSeti = new Set(Array.isArray(izinliIsimleri) ? izinliIsimleri : [izinliIsimleri].filter(Boolean));
    const calisan = marketKalici().filter(p => !izinliSeti.has(p.isim));
    const geciciler = marketPersoneller.filter(p => geciciMusait(p, tarih))
        .filter(p => (haftaCalismaGunleri[p.isim] || 0) < 6)
        .sort((a, b) => (sayac[a.isim]?.saat || 0) - (sayac[b.isim]?.saat || 0));
    while (calisan.length < 3 && geciciler.length) calisan.push(geciciler.shift());
    return calisan;
}

function marketGunuKur(tarih, calisanlar, izinli, onceki, sayac, ekKisit = () => true, kesinKisit = false, izinDonusleri = new Set()) {
    const slotlar = calisanlar.length >= 3 ? ['gece8', 'sabah8', 'aksam8'] : ['gece12', 'gunduz12'];
    const yetkinSlot = (k) => k.startsWith('gece') ? 'gece' : 'gunduz';
    const adaylar = permutasyonlar(calisanlar.slice(0, slotlar.length));
    const izinDonusuOk = (perm) => perm.every((p, i) =>
        !(slotlar[i].startsWith('gece') && izinDonusleri.has(p.isim)));
    const dinlenmeOk = (perm) => perm.every((p, i) =>
        dinlenmeYeterli(onceki[p.isim], slotlar[i])
        && ekKisit(p, slotlar[i]));
    const yetkinOk = (perm) => perm.every((p, i) =>
        marketIzinDonusuYetkin(p, yetkinSlot(slotlar[i]), izinDonusleri.has(p.isim)));
    const secenekler = [
        adaylar.filter(p => izinDonusuOk(p) && dinlenmeOk(p) && yetkinOk(p)),
        ...(!kesinKisit && slotlar.length === 2 ? [adaylar.filter(izinDonusuOk)] : [])
    ];
    const havuz = secenekler.find(h => h.length) || [];
    if (!havuz.length) return null;
    const saatDegeri = (p) => sayac[p.isim] || { saat: 0, geceSaat: 0 };
    // Saat bazlı denge: toplam ve gece saatlerinin karelerini en aza indirir
    let en = null, enPuan = Infinity, enDurumPuani = Infinity;
    for (const perm of havuz) {
        const durumPuani = perm.reduce((toplam, p, i) => toplam
            + (slotlar[i].startsWith('gece') && personelAktifMi(p) ? 1 : 0)
            + (slotlar[i] === 'aksam8' && !personelAktifMi(p) ? 1 : 0), 0);
        const puan = perm.reduce((t, p, i) => {
            const sure = vardiyaSuresi(slotlar[i]);
            const toplam = saatDegeri(p).saat + sure;
            const gece = saatDegeri(p).geceSaat + (slotlar[i].startsWith('gece') ? sure : 0);
            return t + toplam * toplam + gece * gece;
        }, 0);
        if (durumPuani < enDurumPuani || (durumPuani === enDurumPuani && puan < enPuan)) {
            enDurumPuani = durumPuani;
            enPuan = puan;
            en = perm;
        }
    }
    en.forEach((p, i) => {
        if (!sayac[p.isim]) return;
        const sure = vardiyaSuresi(slotlar[i]);
        sayac[p.isim].saat += sure;
        if (slotlar[i].startsWith('gece')) sayac[p.isim].geceSaat += sure;
    });
    if (slotlar.length === 2) {
        return { tarih, tip: "izin_gunu", gecePersonel: en[0], gunduzPersonel: en[1], izinli };
    }
    return { tarih, tip: "normal", gece8: [en[0]], sabah8: [en[1]], aksam8: [en[2]], izinli };
}

function marketAtanmayanGeciciler(vardiyalar) {
    const atananlar = new Set(vardiyalar.flatMap(v => Object.keys(marketOncekiVardiyalar(v))));
    return marketPersoneller
        .filter(p => p.gecici && !atananlar.has(p.isim))
        .map(p => p.isim);
}

// Benzinlikten markete ödünç verilen personelin o günkü market vardiyası ({isim: vardiyaAnahtarı})
function marketOduncHaritasi(tarih) {
    const t = tarihAnahtar(tarih);
    const v = marketVardiyalarGuncel.find(x => tarihAnahtar(x.tarih) === t);
    const sonuc = {};
    if (!v) return sonuc;
    const gunluk = marketOncekiVardiyalar(v);
    for (const [k, arr] of Object.entries(marketAlanlari(v))) {
        for (const p of arr) if (p?.odunc && gunluk[p.isim] === k) sonuc[p.isim] = k;
    }
    return sonuc;
}

// Benzinlik tarafında bu personelin o gün markete verilmesini engelleyen neden (yoksa null)
function benzinlikCakisma(isim, tarih, marketVardiya) {
    if (izinKontrol(isim, tarih)) return 'yıllık izinli';
    const gunBul = (t) => vardiyalarGuncel.find(v => tarihAnahtar(v.tarih) === tarihAnahtar(t));
    if (gundekiVardiya(gunBul(tarih), isim)) return 'o gün benzinlikte çalışıyor';
    const dun = gundekiVardiya(gunBul(gunEkle(tarih, -1)), isim);
    if (!dinlenmeYeterli(dun, marketVardiya)) return `dünkü benzinlik (${dun}) vardiyasından sonra dinlenemez`;
    const yarin = gundekiVardiya(gunBul(gunEkle(tarih, 1)), isim);
    if (!dinlenmeYeterli(marketVardiya, yarin)) return `yarınki benzinlik (${yarin}) vardiyasından önce dinlenemez`;
    return null;
}

function benzinlikYedekMi(isim, tarih) {
    const vardiya = vardiyalarGuncel.find(v => tarihAnahtar(v.tarih) === tarihAnahtar(tarih));
    return !!vardiya && gunlukDinlenmeDurumu(vardiya).yedek.includes(isim);
}

function marketVardiyaOlustur(haftaSayisi, baslangic, izinGunleriTercihi = null, ortakTaslak = false) {
    const kalici = marketKalici();
    if (kalici.length !== 3) {
        return { hata: `Market için tam 3 kalıcı personel gerekli! Mevcut: ${kalici.length}` };
    }
    const izinSecimi = izinGunleriTercihi
        ? { izinGunleri: izinGunleriTercihi }
        : marketIzinGunleriniSec(kalici, haftaSayisi, baslangic);
    if (izinSecimi.hata) return izinSecimi;
    const izinGunleri = izinSecimi.izinGunleri;
    const sayac = marketSayac();
    const vardiyalar = [];
    const haftaCalismaGunleri = {};
    const oncekiDonemVardiyasi = marketOncekiDonemVardiyasiBul(baslangic);
    let eksikTaslak = false;
    for (let gun = 0; gun < haftaSayisi * 7; gun++) {
        const tarih = gunEkle(baslangic, gun);
        const izinliler = kalici.filter(p => izinGunleri[p.isim] === tarih.getDay());
        const izinli = izinliler[0] || null;
        const hafta = Math.floor(gun / 7);
        const haftaSayac = haftaCalismaGunleri[hafta] || (haftaCalismaGunleri[hafta] = {});
        const calisanlar = marketGunCalisanlari(tarih, izinliler.map(p => p.isim), sayac, haftaSayac);
        const onceki = gun === 0 ? oncekiDonemVardiyasi : marketOncekiVardiyalar(vardiyalar[gun - 1]);
        const oncekiTarih = gunEkle(tarih, -1);
        const oncekiMarketGun = gun > 0 ? vardiyalar[gun - 1] : marketGununuBul(oncekiTarih);
        const oncekiBenzinGun = benzinlikGununuBul(oncekiTarih);
        const izinDonusleri = new Set(marketPersoneller
            .filter(p => oncekiGunIzinDonusuMu(p.isim, tarih, oncekiBenzinGun, oncekiMarketGun))
            .map(p => p.isim));
        let yeni = marketGunuKur(
            tarih, calisanlar, izinli, onceki, sayac, () => true, false, izinDonusleri
        );
        if (yeni) marketIzinlileriYaz(yeni, izinliler);
        if (!yeni) {
            if (!ortakTaslak) return { hata: `${tarih.toLocaleDateString('tr-TR')} günü için market vardiyası kurulamıyor.` };
            eksikTaslak = true;
            yeni = calisanlar.length >= 3
                ? { tarih, tip: 'normal', gece8: [calisanlar[0]], sabah8: [calisanlar[1]], aksam8: [calisanlar[2]], izinli }
                : { tarih, tip: 'izin_gunu', gecePersonel: calisanlar[0] || null, gunduzPersonel: calisanlar[1] || null, izinli };
            marketIzinlileriYaz(yeni, izinliler);
        }
        vardiyalar.push(yeni);
        for (const isim of Object.keys(marketOncekiVardiyalar(yeni))) {
            haftaSayac[isim] = (haftaSayac[isim] || 0) + 1;
        }
    }
    return { vardiyalar, izinGunleri, oncekiDonemVardiyasi, eksikTaslak };
}

function marketOduncTaslakKur(gun, personel, hafizaKullan, oncekiDonemVardiyasi = {}) {
    const v = marketVardiyalarGuncel[gun];
    if (!v || v.tip !== 'izin_gunu') return null;
    const odunc = {
        isim: personel.isim,
        cinsiyet: personel.cinsiyet,
        aktif: personelAktifMi(personelBul(personel.isim)),
        yetkinlik: personel.marketYetkinlik || 'ikisi_de',
        joker: true,
        marketGorevli: true,
        odunc: true
    };
    const calisanlar = Object.values(marketAlanlari(v)).flat().filter(Boolean);
    if (calisanlar.some(p => p.isim === odunc.isim)) return null;
    calisanlar.push(odunc);
    const onceki = gun === 0
        ? Object.keys(oncekiDonemVardiyasi).length
            ? oncekiDonemVardiyasi : marketOncekiDonemVardiyasiBul(v.tarih)
        : marketOncekiVardiyalar(marketVardiyalarGuncel[gun - 1]);
    const yarin = marketOncekiVardiyalar(marketVardiyalarGuncel[gun + 1]);
    const izinDonusleri = new Set(calisanlar
        .filter(p => oncekiGunIzinDonusuMu(p.isim, v.tarih))
        .map(p => p.isim));
    const yeni = marketGunuKur(
        v.tarih,
        calisanlar,
        marketIzinliler(v)[0] || null,
        onceki,
        marketSayac(),
        (p, slot) => dinlenmeYeterli(slot, yarin[p.isim]),
        true,
        izinDonusleri
    );
    if (!yeni) return null;
    if (gun === 0) {
        const oncekiBenzinVardiyasi = benzinVardiyaHaritasi(benzinlikGununuBul(gunEkle(v.tarih, -1)))[personel.isim]
            || (hafizaKullan ? oncekiGunVardiyalari(v.tarih)[personel.isim] : null);
        const marketVardiyasi = marketOncekiVardiyalar(yeni)[personel.isim];
        if (!dinlenmeYeterli(oncekiBenzinVardiyasi, marketVardiyasi)) return null;
    }
    marketIzinlileriYaz(yeni, marketIzinliler(v));
    return yeni;
}

function ortakMarketJokerKapasite(vardiyalar) {
    const kullanilan = new Set(vardiyalar.flatMap(v =>
        Object.values(marketAlanlari(v)).flat().filter(p => p?.odunc).map(p => p.isim)
    ));
    const gereken = vardiyalar.reduce((toplam, v) => {
        if (v.tip !== 'izin_gunu') return toplam;
        const mevcut = Object.values(marketAlanlari(v)).flat().filter(Boolean).length;
        return toplam + Math.max(0, 3 - mevcut);
    }, 0);
    const adaySayisi = new Set(personeller.filter(p => personelJokerMi(p)
        && !marketPersoneller.some(m => m.isim === p.isim)
        && !kullanilan.has(p.isim)).map(p => p.isim)).size;
    return gereken > adaySayisi
        ? `Market vardiyasını tamamlamak için ${gereken} farklı Joker gerekiyor; planda kullanılabilecek yalnızca ${adaySayisi} Joker var. Joker personel sayısını artırın veya uygun geçici personel ekleyin.`
        : null;
}

function ortakMarketOduncleriniUygula(plan, hafizaKullan, oncekiDonemVardiyasi = {}, benzinPlaniDene = null) {
    const ilkVardiyalar = marketVardiyalarGuncel.slice();
    const kapasiteHatasi = ortakMarketJokerKapasite(ilkVardiyalar);
    if (kapasiteHatasi) return { hata: kapasiteHatasi, benzinSonuc: null };
    const izinGunleri = ilkVardiyalar
        .map((v, gun) => v.tip === 'izin_gunu' ? gun : -1)
        .filter(gun => gun >= 0);
    const kullanilanJokerler = new Set(ilkVardiyalar.flatMap(v =>
        Object.values(marketAlanlari(v)).flat().filter(p => p?.odunc).map(p => p.isim)
    ));
    const baslangic = marketSonBaslangic || ilkVardiyalar[0]?.tarih || new Date();
    let denemeDugumu = 0;
    let benzinDenemeSayisi = 0;
    let sonHata = null;
    let sonucBenzin = null;

    const ara = (sira) => {
        if (++denemeDugumu > 20000) {
            sonHata = 'Market izinleri için tüm geçerli personel yerleşimleri denenemedi; aday sayısı ve dönem uzunluğu çok yüksek.';
            return false;
        }
        if (sira === izinGunleri.length) {
            for (let gun = 0; gun < marketVardiyalarGuncel.length; gun++) {
                if (!marketUcVardiyaTam(marketVardiyalarGuncel[gun])) {
                    sonHata = `${tarihEtiketi(marketVardiyalarGuncel[gun].tarih)} günü market vardiyası üç kişiyle tamamlanamadı.`;
                    return false;
                }
                const dinlenmeHatasi = marketDinlenmeIhlali(gun, oncekiDonemVardiyasi);
                if (dinlenmeHatasi) {
                    sonHata = dinlenmeHatasi;
                    return false;
                }
            }
            if (!benzinPlaniDene) return true;
            if (++benzinDenemeSayisi > 64) {
                sonHata = 'Market personeli için farklı vardiya seçenekleri denendi ancak ortak dinlenme kurallarına uygun benzinlik planı bulunamadı.';
                return false;
            }
            const deneme = benzinPlaniDene();
            if (deneme?.hata) {
                sonHata = deneme.hata;
                return false;
            }
            sonucBenzin = deneme?.vardiyalar ? deneme : null;
            return true;
        }

        const gun = izinGunleri[sira];
        const v = marketVardiyalarGuncel[gun];
        const tarih = new Date(v.tarih);
        const tamamla = () => {
            if (marketUcVardiyaTam(marketVardiyalarGuncel[gun])) return ara(sira + 1);
            if (++denemeDugumu > 20000) {
                sonHata = 'Market izinleri için tüm geçerli Joker yerleşimleri denenemedi; aday sayısı ve dönem uzunluğu çok yüksek.';
                return false;
            }
            const mevcutIsimler = new Set(Object.values(marketAlanlari(marketVardiyalarGuncel[gun]))
                .flat().filter(Boolean).map(p => p.isim));
            const tercih = plan?.[tarihAnahtar(tarih)];
            const adaylar = personeller.filter(p => personelJokerMi(p)
                && !kullanilanJokerler.has(p.isim)
                && !marketPersoneller.some(m => m.isim === p.isim)
                && !izinKontrol(p.isim, tarih)
                && !mevcutIsimler.has(p.isim)
                && (marketYetkin({ yetkinlik: p.marketYetkinlik || 'ikisi_de' }, 'gece')
                    || marketYetkin({ yetkinlik: p.marketYetkinlik || 'ikisi_de' }, 'gunduz')));
            adaylar.sort((a, b) => Number(b.isim === tercih) - Number(a.isim === tercih)
                || ortakCalismaSaatleri(a.isim, tarih, baslangic) - ortakCalismaSaatleri(b.isim, tarih, baslangic)
                || a.isim.localeCompare(b.isim, 'tr'));

            for (const personel of adaylar) {
                const oncekiVardiya = marketVardiyalarGuncel[gun];
                const yeni = marketOduncTaslakKur(gun, personel, hafizaKullan, oncekiDonemVardiyasi);
                if (!yeni) continue;
                marketVardiyalarGuncel[gun] = yeni;
                kullanilanJokerler.add(personel.isim);
                if (tamamla()) return true;
                kullanilanJokerler.delete(personel.isim);
                marketVardiyalarGuncel[gun] = oncekiVardiya;
                if (denemeDugumu > 20000) return false;
            }
            if (!sonHata) {
                sonHata = `${tarihEtiketi(tarih)} günü market vardiyasını tamamlamak için uygun ödünç personel bulunamadı; farklı Joker uygunluğunu, market yetkinliğini ve komşu gün dinlenme sürelerini kontrol edin.`;
            }
            return false;
        };
        return tamamla();
    };

    const basarili = ara(0);
    if (!basarili) marketVardiyalarGuncel = ilkVardiyalar;
    return {
        hata: basarili ? null : sonHata,
        benzinSonuc: basarili ? sonucBenzin : null
    };
}

function ortakMarketYenidenPlanla(taslak, baslangic, oncekiDonemVardiyasi, benzinPlaniDene) {
    const ilkVardiyalar = marketVardiyalarGuncel;
    const kapasiteHatasi = ortakMarketJokerKapasite(taslak);
    if (kapasiteHatasi) return { hata: kapasiteHatasi, benzinSonuc: null };
    const vardiyalar = [];
    const yuk = {};
    const calisma = {};
    const kullanilanJokerler = new Set(taslak.flatMap(v =>
        Object.values(marketAlanlari(v)).flat().filter(p => p?.odunc).map(p => p.isim)
    ));
    const slotlar = ['gece8', 'sabah8', 'aksam8'];
    const oncekiBenzin = benzinlikGununuBul(gunEkle(baslangic, -1));
    const oncekiMarket = marketGununuBul(gunEkle(baslangic, -1));
    const cikmazlar = new Set();
    let deneme = 0, benzinDeneme = 0, hata = null, hataGunu = -1, benzinSonuc = null;
    let siniraUlasti = false;

    const ara = gun => {
        if (++deneme > 50000) {
            siniraUlasti = true;
            return false;
        }
        if (gun === taslak.length) {
            if (++benzinDeneme > 64) {
                siniraUlasti = true;
                return false;
            }
            marketVardiyalarGuncel = vardiyalar.slice();
            const sonuc = benzinPlaniDene();
            if (sonuc.hata) { hata = sonuc.hata; return false; }
            benzinSonuc = sonuc;
            return true;
        }
        const v = taslak[gun];
        const tarih = new Date(v.tarih);
        const hafta = Math.floor(gun / 7);
        const gunSayilari = calisma[hafta] || (calisma[hafta] = {});
        const oncekiGun = gun ? vardiyalar[gun - 1] : oncekiMarket;
        const onceki = gun ? marketOncekiVardiyalar(oncekiGun) : oncekiDonemVardiyasi;
        const durumAnahtari = JSON.stringify([
            gun,
            Object.entries(onceki).sort(([a], [b]) => a.localeCompare(b, 'tr')),
            marketIzinliler(oncekiGun).map(p => typeof p === 'string' ? p : p.isim).sort(),
            Object.entries(gunSayilari).sort(([a], [b]) => a.localeCompare(b, 'tr')),
            [...kullanilanJokerler].sort()
        ]);
        if (cikmazlar.has(durumAnahtari)) return false;
        const baslangicBenzinDenemesi = benzinDeneme;
        const mevcut = Object.values(marketAlanlari(v)).flat().filter(Boolean);
        const oduncAdedi = v.tip === 'izin_gunu' ? Math.max(0, 3 - mevcut.length) : 0;
        const oduncAdaylari = v.tip === 'izin_gunu'
            ? personeller.filter(p => personelJokerMi(p) && !izinKontrol(p.isim, tarih)
                && !kullanilanJokerler.has(p.isim)
                && !marketPersoneller.some(m => m.isim === p.isim))
                .map(p => ({ isim:p.isim, cinsiyet:p.cinsiyet, aktif:personelAktifMi(p),
                    yetkinlik:p.marketYetkinlik || 'ikisi_de', joker:true, marketGorevli:true, odunc:true }))
            : [];
        const oduncSecenekleri = v.tip === 'izin_gunu'
            ? kombinasyonlar(oduncAdaylari, oduncAdedi)
            : [[]];
        const secenekler = [];
        for (const oduncler of oduncSecenekleri) {
            const kisiler = [...mevcut, ...oduncler];
            if (kisiler.length !== 3 || new Set(kisiler.map(p => p.isim)).size !== 3) continue;
            for (const perm of permutasyonlar(kisiler)) {
                const uygun = perm.every((p, i) => {
                    const dun = gunEkle(tarih, -1);
                    const izinDonusu = izinKontrol(p.isim, dun)
                        || marketIzinliler(oncekiGun).some(x => (typeof x === 'string' ? x : x.isim) === p.isim)
                        || (gun === 0 && oncekiBenzin
                            && [...haftalikIzinIsimleri(oncekiBenzin), ...ekIzinliIsimleri(oncekiBenzin)].includes(p.isim));
                    if ((gunSayilari[p.isim] || 0) >= 6
                        || !marketIzinDonusuYetkin(p, i === 0 ? 'gece' : 'gunduz', izinDonusu)
                        || !dinlenmeYeterli(onceki[p.isim], slotlar[i])) return false;
                    return i !== 0 || !izinDonusu;
                });
                if (!uygun) continue;
                const durumPuani = perm.reduce((sum, p, i) => sum
                    + (i === 0 && personelAktifMi(p) ? 1 : 0)
                    + (i === 2 && !personelAktifMi(p) ? 1 : 0), 0);
                const puan = perm.reduce((sum, p, i) => sum
                    + (yuk[p.isim]?.toplam || 0) + (i === 0 ? (yuk[p.isim]?.gece || 0) * 2 : 0), 0);
                secenekler.push({ perm, puan, durumPuani, oduncIsimleri: oduncler.map(p => p.isim) });
            }
        }
        secenekler.sort((a, b) => a.durumPuani - b.durumPuani || a.puan - b.puan);
        if (!secenekler.length && gun >= hataGunu) {
            hataGunu = gun;
            hata = `${tarihEtiketi(tarih)} günü market vardiyasına üç kişi yerleştirilemedi. Personel yetkinliklerini, önceki günün vardiyalarını ve yeterli sayıda farklı Joker bulunduğunu kontrol edin.`;
            cikmazlar.add(durumAnahtari);
            return false;
        }
        for (const { perm, oduncIsimleri } of secenekler) {
            const yeni = { tarih, tip:'normal', gece8:[perm[0]], sabah8:[perm[1]], aksam8:[perm[2]] };
            marketIzinlileriYaz(yeni, marketIzinliler(v));
            vardiyalar.push(yeni);
            oduncIsimleri.forEach(isim => kullanilanJokerler.add(isim));
            perm.forEach((p, i) => {
                const sayac = yuk[p.isim] || (yuk[p.isim] = { toplam:0, gece:0 });
                sayac.toplam++;
                if (i === 0) sayac.gece++;
                gunSayilari[p.isim] = (gunSayilari[p.isim] || 0) + 1;
            });
            if (ara(gun + 1)) return true;
            vardiyalar.pop();
            oduncIsimleri.forEach(isim => kullanilanJokerler.delete(isim));
            perm.forEach((p, i) => {
                yuk[p.isim].toplam--;
                if (i === 0) yuk[p.isim].gece--;
                gunSayilari[p.isim]--;
            });
            if (siniraUlasti) return false;
        }
        if (!siniraUlasti && benzinDeneme === baslangicBenzinDenemesi) cikmazlar.add(durumAnahtari);
        return false;
    };

    if (ara(0)) return { hata:null, benzinSonuc };
    marketVardiyalarGuncel = ilkVardiyalar;
    return { hata: siniraUlasti
        ? 'Farklı market vardiya kombinasyonları denendi ancak arama sınırına ulaşıldı; uygun bir plan bulunup bulunmadığı kesinleşmedi.'
        : hata || 'Market için üç kişilik vardiya oluşturulamadı.' };
}

function ortakDinlenmeHatasi(benzin, market, baslangic) {
    let oncekiBenzin = benzinlikGununuBul(gunEkle(baslangic, -1));
    let oncekiMarket = marketGununuBul(gunEkle(baslangic, -1));
    let onceki = {
        ...benzinVardiyaHaritasi(oncekiBenzin),
        ...marketOncekiVardiyalar(oncekiMarket)
    };
    for (let i = 0; i < benzin.length; i++) {
        const bugun = { ...benzinVardiyaHaritasi(benzin[i]), ...marketOncekiVardiyalar(market[i]) };
        for (const [isim, vardiya] of Object.entries(bugun)) {
            if (VARDIYA_SAATLERI[vardiya][0] === 0
                && oncekiGunIzinDonusuMu(isim, benzin[i].tarih, oncekiBenzin, oncekiMarket)) {
                return `${isim} için ${tarihEtiketi(benzin[i].tarih)} izin dönüşünde 00:00 vardiyası uygun değil.`;
            }
            if (!benzinVardiyaGecisiUygun(onceki[isim], vardiya)) {
                return `${isim} için ${tarihEtiketi(benzin[i].tarih)} günü önceki 16:00-00:00 vardiyasından sonra 07:00-15:00 veya 08:00-16:00 vardiyası uygun değil.`;
            }
            if (!dinlenmeYeterli(onceki[isim], vardiya)) {
                return `${isim} için ${tarihEtiketi(benzin[i].tarih)} vardiyasından önce ${dinlenmeSaati(onceki[isim], vardiya)} saat dinlenme var (en az ${MIN_DINLENME_SAATI} saat gerekli).`;
            }
        }
        onceki = bugun;
        oncekiBenzin = benzin[i];
        oncekiMarket = market[i];
    }
    return null;
}

function marketParametreleri() {
    let hafta = parseInt($('marketHaftaSayisi')?.value);
    if (!(hafta >= 1)) hafta = 4;
    hafta = Math.min(hafta, 12);
    const baslangic = tarihCoz($('marketBaslangicTarihi')?.value) || bugun();
    return { hafta, baslangic };
}

async function ortakTakvimOlustur() {
    const { gunSayisi, baslangic } = benzinlikParametreleri();
    if (gunSayisi % 7 !== 0) {
        alert('Ortak vardiya oluşturmak için benzinlik gün sayısı 7’nin katı olmalıdır.');
        return;
    }
    const hafta = gunSayisi / 7;
    const taslak = benzinTaslak || marketTaslak || duzenlemeModu || marketDuzenlemeModu;
    if (taslak && !confirm('Mevcut çizelgelerde kaydedilmemiş değişiklikler var. Ortak vardiyaya geçerseniz bunlar kaybolur. Devam edilsin mi?')) return;

    let benzinKaydi, marketKaydi;
    try {
        [benzinKaydi, marketKaydi] = await Promise.all([
            takvimOku('guzelel_takvim', 'takvimler', baslangic, gunSayisi, true),
            takvimOku('guzelel_market_takvim', 'market_takvimler', baslangic, hafta, true)
        ]);
    } catch (e) {
        alert('Seçilen dönemlerin kayıtları kontrol edilemedi. Mevcut çizelgeler korunuyor.');
        return;
    }
    if ((benzinKaydi || marketKaydi) && !confirm('Bu dönemlerden en az biri kayıtlı. Yeni çizelgeler oluşturulacak; ilgili Onayla düğmesiyle kaydedildiğinde aynı dönemin eski kaydı değiştirilir. Devam edilsin mi?')) return;

    try {
        if (!await oncekiDonemSiniriniHazirla(baslangic)) return;
    } catch (e) {
        console.error('Önceki dönem kontrol edilemedi', e);
        alert('Önceki dönemin vardiyaları kontrol edilemedi. Mevcut çizelgeler korundu; bağlantıyı kontrol edip tekrar deneyin.');
        return;
    }

    const oncekiMarket = marketVardiyalarGuncel;
    const marketSonTarih = marketSonBaslangic, marketSonUzunluk = marketSonHafta;
    const oncekiMarketTaslak = marketTaslak;
    const oncekiMarketTarihi = $('marketBaslangicTarihi').value;
    const oncekiMarketHaftasi = $('marketHaftaSayisi').value;
    const oncekiBenzin = vardiyalarGuncel;
    const oncekiBenzinBaslangic = sonBaslangic;
    const oncekiBenzinGunSayisi = sonGunSayisi;
    const oncekiBenzinTaslak = benzinTaslak;
    const kalici = marketKalici();
    if (kalici.length !== 3) {
        alert(`Market için tam 3 kalıcı personel gerekli! Mevcut: ${kalici.length}`);
        return;
    }
    const izinSecimi = marketIzinPlanlariniSec(kalici, hafta, baslangic);
    if (izinSecimi.hata) { alert(izinSecimi.hata); return; }
    const siraliIzinPlanlari = [];
    const kalanPlanlar = izinSecimi.planlar.slice();
    const kullanilanGunler = {};
    while (kalanPlanlar.length) {
        let en = 0, enAz = Infinity;
        for (let i = 0; i < kalanPlanlar.length; i++) {
            const tekrar = Object.entries(kalanPlanlar[i]).reduce((sum, [isim, gun]) =>
                sum + (kullanilanGunler[isim]?.[gun] || 0), 0);
            if (tekrar < enAz) { enAz = tekrar; en = i; }
        }
        const [plan] = kalanPlanlar.splice(en, 1);
        siraliIzinPlanlari.push(plan);
        for (const [isim, gun] of Object.entries(plan)) {
            const gunler = kullanilanGunler[isim] || (kullanilanGunler[isim] = {});
            gunler[gun] = (gunler[gun] || 0) + 1;
        }
    }
    const izinPlanlari = siraliIzinPlanlari;
    const hafizaKullan = $('hafizaKullan').value === 'evet';
    const denemeSayisi = Math.max(12, Math.round(140 / gunSayisi));
    let benzinSonuc = null;
    let eksikUcuncu = null;
    let oduncHatasi = null;
    let izinCinsiyetHatasi = null;
    let marketSonuc = null;
    const benzinPlaniDene = () => {
        const adayBenzin = vardiyaOlusturYeni(gunSayisi, baslangic, hafizaKullan, denemeSayisi);
        if (adayBenzin.hata) {
            if (adayBenzin.hataKodu === 'haftalik-izin-cinsiyet') izinCinsiyetHatasi = adayBenzin;
            return adayBenzin;
        }
        const dinlenmeHatasi = ortakDinlenmeHatasi(adayBenzin.vardiyalar, marketVardiyalarGuncel, baslangic);
        if (dinlenmeHatasi) return { hata: dinlenmeHatasi };
        eksikUcuncu = marketVardiyalarGuncel.find(v => !marketUcVardiyaTam(v)) || null;
        if (eksikUcuncu) return { hata: `${tarihEtiketi(eksikUcuncu.tarih)} günü market vardiyası üç kişiyle tamamlanamadı.` };
        return adayBenzin;
    };
    for (const izinPlani of izinPlanlari) {
        marketVardiyalarGuncel = oncekiMarket;
        marketSonuc = marketVardiyaOlustur(hafta, baslangic, izinPlani, true);
        if (marketSonuc.hata) { oduncHatasi = marketSonuc.hata; continue; }
        marketVardiyalarGuncel = marketSonuc.vardiyalar.slice();
        marketSonBaslangic = baslangic;
        marketSonHafta = hafta;
        const ortakPlanlar = ortakOduncPlanlariniOlustur(gunSayisi, baslangic);
        let oduncSonuc = marketSonuc.eksikTaslak ? { hata: 'Taslak yeniden planlanmalı.' }
            : ortakMarketOduncleriniUygula(
                ortakPlanlar[0] || {}, hafizaKullan, marketSonuc.oncekiDonemVardiyasi, benzinPlaniDene
            );
        if (izinCinsiyetHatasi) {
            oduncHatasi = izinCinsiyetHatasi.hata;
            break;
        }
        if (oduncSonuc.hata) {
            oduncSonuc = ortakMarketYenidenPlanla(
                marketSonuc.vardiyalar, baslangic, marketSonuc.oncekiDonemVardiyasi, benzinPlaniDene
            );
        }
        if (oduncSonuc.hata) { oduncHatasi = oduncSonuc.hata; continue; }
        benzinSonuc = oduncSonuc.benzinSonuc;
        vardiyalarGuncel = benzinSonuc.vardiyalar;
        sonBaslangic = baslangic;
        sonGunSayisi = gunSayisi;
        break;
    }
    const izinGunleri = marketVardiyalarGuncel.filter(v => marketIzinliler(v).length > 0).length;
    if (!benzinSonuc) {
        marketVardiyalarGuncel = oncekiMarket;
        marketSonBaslangic = marketSonTarih;
        marketSonHafta = marketSonUzunluk;
        marketTaslak = oncekiMarketTaslak;
        $('marketBaslangicTarihi').value = oncekiMarketTarihi;
        $('marketHaftaSayisi').value = oncekiMarketHaftasi;
        vardiyalarGuncel = oncekiBenzin;
        sonBaslangic = oncekiBenzinBaslangic;
        sonGunSayisi = oncekiBenzinGunSayisi;
        benzinTaslak = oncekiBenzinTaslak;
        const hata = oduncHatasi
            || `${tarihEtiketi(eksikUcuncu?.tarih || baslangic)} günü için ortak vardiya kurallara uygun oluşturulamadı.`;
        alert(`${hata} Tüm otomatik market izin günü seçenekleri denendi; kuralları sağlayan ortak plan bulunamadı.`);
        return;
    }

    benzinTaslak = true;
    marketTaslak = true;
    marketIzinGunleriniUygula(marketSonuc.izinGunleri);
    marketPersonelListesiniGoster();
    await veriKaydet();
    $('marketBaslangicTarihi').value = tarihAnahtar(baslangic);
    $('marketHaftaSayisi').value = hafta;
    takvimiGoster(vardiyalarGuncel, '✅ Benzinlik ve market birlikte oluşturuldu. Benzinlik personeli haftada en fazla 6 gün çalışacak şekilde planlandı.');
    if (benzinSonuc.uyarilar.length) {
        $('kontrolMesaji').innerHTML += `<div class="uyari">⚠️ ${esc(benzinSonuc.uyarilar.slice(0, 5).join(' | '))}${benzinSonuc.uyarilar.length > 5 ? ` (+${benzinSonuc.uyarilar.length - 5} gün daha)` : ''}</div>`;
    }
    $('marketTabloWrapper').style.display = 'block';
    marketTabloyuGoster(marketVardiyalarGuncel);
    mesajGoster('marketKontrolMesaji', 'basarili',
        `✅ Ortak plan hazır. ${izinGunleri} market izin gününün tamamı üç kişiyle 8 saatlik vardiyalara tamamlandı.`);
}

async function ortakTakvimYukle() {
    const { gunSayisi, baslangic } = benzinlikParametreleri();
    if (gunSayisi % 7 !== 0) {
        alert('Birlikte açmak için gün sayısı 7’nin katı olmalıdır.');
        return;
    }
    if ((benzinTaslak || marketTaslak || duzenlemeModu || marketDuzenlemeModu)
        && !confirm('Kaydedilmemiş çizelge değişiklikleri var. Seçilen kayıtlı dönemi açarsanız bu değişiklikler kaybolur. Devam edilsin mi?')) return;
    let benzinKaydi, marketKaydi;
    try {
        [benzinKaydi, marketKaydi] = await Promise.all([
            takvimOku('guzelel_takvim', 'takvimler', baslangic, gunSayisi, true),
            takvimOku('guzelel_market_takvim', 'market_takvimler', baslangic, gunSayisi / 7, true)
        ]);
    } catch (e) {
        alert('İki vardiyanın kayıtları kontrol edilemedi; mevcut çizelgeler korundu.');
        return;
    }
    if (!benzinKaydi || !marketKaydi) {
        alert('Bu dönem için benzinlik ve market kayıtlarının ikisi birlikte bulunamadı. Mevcut çizelgeler korundu.');
        return;
    }
    const market = marketNormalize(marketKaydi);
    const benzinGecerli = Array.isArray(benzinKaydi) && benzinKaydi.length
        && benzinKaydi.every(v => v && !Number.isNaN(new Date(v.tarih).getTime())
            && ['gece', 'sabah', 'aksam'].every(t => Array.isArray(v[t])));
    if (!market || !benzinGecerli) {
        alert('Seçilen dönemin kayıtlarından biri geçersiz. Mevcut çizelgeler korundu.');
        return;
    }
    $('marketBaslangicTarihi').value = tarihAnahtar(baslangic);
    $('marketHaftaSayisi').value = gunSayisi / 7;
    await marketTakvimOlustur(false, marketKaydi, true);
    await takvimOlustur(false, benzinKaydi, true);
}

// Kayıtlı personeli güncel listeyle eşler; silinenleri çizelgede korur.
function marketNormalize(kayit) {
    const bul = (p) => {
        if (!p) return null;
        if (p.odunc) {
            const b = personelBul(p.isim);
            return b ? {
                isim: b.isim, cinsiyet: b.cinsiyet,
                yetkinlik: b.marketYetkinlik || 'ikisi_de',
                joker: personelJokerMi(b), marketGorevli: personelJokerMi(b), odunc: true
            }
                : (p.isim ? p : null);
        }
        return marketPersoneller.find(m => m.isim === p.isim) || (p.isim ? p : null);
    };
    const sonuc = [];
    for (const v of kayit) {
        if (!v || typeof v !== 'object') return null;
        const tarih = new Date(v.tarih);
        if (Number.isNaN(tarih.getTime())) return null;
        const eskiIzinliler = Array.isArray(v.izinliler)
            ? v.izinliler
            : [...(v.izinli ? [v.izinli] : []), ...(v.ekIzinliler || [])];
        const izinliler = eskiIzinliler.map(bul);
        if (eskiIzinliler.some((p, i) => p && !izinliler[i])) return null;
        const benzersizIzinliler = [...new Map(izinliler.filter(Boolean).map(p => [p.isim, p])).values()];
        const izinli = benzersizIzinliler[0] || null;
        const ekIzinliler = benzersizIzinliler.slice(1);
        if (v.tip === "izin_gunu") {
            const g = bul(v.gecePersonel), d = bul(v.gunduzPersonel);
            if ((v.gecePersonel && !g) || (v.gunduzPersonel && !d)) return null;
            sonuc.push({ tarih, tip: "izin_gunu", gecePersonel: g, gunduzPersonel: d, izinli, ekIzinliler });
        } else if (v.tip === "normal") {
            const alan = ['gece8', 'sabah8', 'aksam8'].map(k => v[k]?.[0] || null);
            const a = alan.map(bul);
            if (alan.some((p, i) => p && !a[i])) return null;
            sonuc.push({ tarih, tip: "normal", gece8: [a[0]], sabah8: [a[1]], aksam8: [a[2]], izinli, ekIzinliler });
        } else return null;
    }
    return sonuc;
}

function marketPersonelListesiniGoster() {
    const c = $('marketPersonelListesi');
    if (!marketPersoneller.length) { c.innerHTML = '<div class="uyari">⚠️ Henüz market personeli eklenmemiş. Tam 3 kalıcı personel gerekli.</div>'; return; }
    c.innerHTML = marketPersoneller.map((p, idx) => {
        const yet = p.yetkinlik === 'ikisi_de' ? 'Gece+Gündüz' : p.yetkinlik === 'sadece_gece' ? 'Sadece Gece' : 'Sadece Gündüz';
        const ek = p.gecici
            ? `⏱️ Geçici: ${tarihCoz(p.baslangic).toLocaleDateString('tr-TR')} - ${tarihCoz(p.bitis).toLocaleDateString('tr-TR')}`
            : marketIzinTercihi(p) !== null ? `Sabit izin: ${GUN_ADLARI[marketIzinTercihi(p)]}`
                : Number.isInteger(p.izinGunu) ? `Son sistem seçimi: ${GUN_ADLARI[p.izinGunu]}` : 'İzin günü çizelge oluşturulurken seçilecek';
        const izinTercihi = !p.gecici ? `<select aria-label="${esc(p.isim)} izin günü tercihi" onchange="marketIzinTercihiGuncelle(${idx}, this.value)">
            <option value="otomatik"${marketIzinTercihi(p) === null ? ' selected' : ''}>Otomatik seç</option>
            ${GUN_ADLARI.map((gun, i) => `<option value="${i}"${marketIzinTercihi(p) === i ? ' selected' : ''}>${gun}</option>`).join('')}
        </select>` : '';
        const izinDonusu = !p.gecici && p.yetkinlik === 'sadece_gece'
            ? `<select aria-label="${esc(p.isim)} izin dönüşü gündüz" onchange="marketIzinDonusuGunduzGuncelle(${idx}, this.value)">
                <option value="hayir"${p.izinDonusuGunduz ? '' : ' selected'}>İzin dönüşü gündüz: Hayır</option>
                <option value="evet"${p.izinDonusuGunduz ? ' selected' : ''}>İzin dönüşü gündüz: Evet</option>
            </select>` : '';
        return `
        <div class="personel-card ${p.cinsiyet === 'E' ? 'erkek' : 'kadin'}">
            ${p.cinsiyet === 'E' ? '👨' : '👩'} <strong>${esc(p.isim)}</strong>
            <span style="font-size:11px; background:#e2e8f0; padding:2px 8px; border-radius:20px;">${yet} | ${ek}</span>
            <select aria-label="${esc(p.isim)} aktiflik durumu" onchange="marketPersonelAktiflikGuncelle(${idx}, this.value)">
                <option value="aktif"${personelAktifMi(p) ? ' selected' : ''}>Aktif</option>
                <option value="pasif"${personelAktifMi(p) ? '' : ' selected'}>Pasif</option>
            </select>
            ${izinTercihi}
            ${izinDonusu}
            <button onclick="marketPersonelSil(${idx})">✖</button>
        </div>`;
    }).join('');
}

async function marketPersonelEkle() {
    const isim = $('marketYeniIsim').value.trim().toLocaleUpperCase('tr-TR');
    if (!isim) { alert("Market personel adı girin"); return; }
    if (marketPersoneller.some(p => p.isim === isim)) { alert("Bu market personeli zaten var!"); return; }
    const kisi = {
        isim, cinsiyet: $('marketYeniCinsiyet').value,
        aktif: $('marketYeniDurum').value !== 'pasif',
        yetkinlik: $('marketYeniYetkinlik').value
    };
    if ($('marketKadro').value === 'gecici') {
        const bas = $('marketGeciciBas').value, bit = $('marketGeciciBit').value;
        if (!bas || !bit) { alert("Geçici personel için çalışabileceği ilk ve son günü girin"); return; }
        if (bit < bas) { alert("Bitiş tarihi başlangıçtan önce olamaz"); return; }
        Object.assign(kisi, { gecici: true, baslangic: bas, bitis: bit });
    } else {
        if (marketKalici().length >= 3) { alert("Kalıcı kadro en fazla 3 kişi olabilir. Ek ihtiyaç için geçici personel ekleyin."); return; }
        const tercih = $('marketYeniIzinGunu').value;
        kisi.izinTercihi = tercih === 'otomatik' ? null : Number(tercih);
        if (kisi.izinTercihi !== null
            && marketKalici().filter(p => marketIzinTercihi(p) === kisi.izinTercihi).length >= 2) {
            alert('Aynı gün markette en fazla iki kalıcı personel izinli olabilir.');
            return;
        }
    }
    marketPersoneller.push(kisi);
    $('marketYeniIsim').value = '';
    $('marketYeniDurum').value = 'aktif';
    $('marketYeniIzinGunu').value = 'otomatik';
    marketPersonelListesiniGoster();
    await veriKaydet();
    await marketKadroDegisinceYenile();
}

window.marketPersonelSil = async function (idx) {
    const uyari = marketVardiyalarGuncel.length ? ' Mevcut çizelge korunur; personeli çizelgeden ayrıca düzenleyin.' : '';
    if (!confirm(`${marketPersoneller[idx].isim} silinsin mi?${uyari}`)) return;
    marketPersoneller.splice(idx, 1);
    marketPersonelListesiniGoster();
    await veriKaydet();
    await marketKadroDegisinceYenile();
};

window.marketPersonelAktiflikGuncelle = async function (idx, deger) {
    const personel = marketPersoneller[idx];
    if (!personel || !['aktif', 'pasif'].includes(deger)) {
        alert('Market personelinin durumu güncellenemedi: geçersiz seçim.');
        return;
    }
    personel.aktif = deger === 'aktif';
    marketPersonelListesiniGoster();
    await veriKaydet();
    await marketKadroDegisinceYenile();
};

async function marketKadroDegisinceYenile() {
    if (!marketVardiyalarGuncel.length) {
        if (await sonTakvimOku('guzelel_market_son_kayit', 'market_takvimler')) {
            $('marketTabloWrapper').style.display = 'block';
            mesajGoster('marketKontrolMesaji', 'uyari', '⚠️ Kayıtlı çizelge korunuyor. Yeniden oluşturmak için ilgili düğmeyi kullanın.');
            return;
        }
        await marketTakvimOlustur();
        return;
    }
    mesajGoster('marketKontrolMesaji', 'uyari', '⚠️ Market kadrosu değişti. Mevcut çizelge korundu; değişiklikleri uygulamak için çizelgeyi düzenleyin veya yeniden oluşturun.');
}

function marketEtiket(p, gun, vardiya, saat) {
    if (!p) return `<span class="market-personel-etiket market-bos-slot" data-gun="${gun}" data-vardiya="${vardiya}">⚠️ Boş vardiya<br><span class="saat-bilgisi">${saat}</span></span>`;
    const not = p.odunc ? ' <small class="market-odunc-notu">(ödünç)</small>' : p.gecici ? ' ⏱️<small>(geçici)</small>' : '';
    return `<span class="market-personel-etiket ${p.cinsiyet === 'E' ? 'erkek' : 'kadin'}" data-p="${esc(p.isim)}" data-gun="${gun}" data-vardiya="${vardiya}">${esc(p.isim)}${not}<br><span class="saat-bilgisi">${saat}</span></span>`;
}

function marketTabloyuGoster(vardiyalar) {
    if (!vardiyalar || !vardiyalar.length) {
        $('marketTabloAlan').innerHTML = '<div class="uyari">Henüz market vardiyası oluşturulmamış.</div>';
        return;
    }
    let html = `<table class="market-vardiya-tablosu"><thead>
        <tr><th>TARİH / GÜN</th><th>🌙 GECE (00-08)</th><th>☀️ SABAH (08-16)</th><th>🌆 AKŞAM (16-00)</th><th>📌 İZİNLİLER</th></tr>
        </thead><tbody>`;
    vardiyalar.forEach((v, i) => {
        const izinGunu = v.tip === "izin_gunu";
        html += `<tr data-market-gun="${i}"><td class="tarih-hucre"><strong>${tarihEtiketi(v.tarih)}</strong>${izinGunu ? '<br><span class="izin-gunu-badge">3. PERSONEL GEREKLİ</span>' : ''}</td>`;
        if (!izinGunu) {
            html += `<td class="market-gece">${v.gece8.map(p => marketEtiket(p, i, 'gece8', '00:00-08:00')).join('')}</td>`;
            html += `<td class="market-gunduz">${v.sabah8.map(p => marketEtiket(p, i, 'sabah8', '08:00-16:00')).join('')}</td>`;
            html += `<td class="market-aksam">${v.aksam8.map(p => marketEtiket(p, i, 'aksam8', '16:00-00:00')).join('')}</td>`;
        } else {
            html += `<td class="market-gece">${marketEtiket(v.gecePersonel, i, 'gece12', '00:00-12:00')}</td>`;
            html += `<td class="market-gunduz" colspan="2">${marketEtiket(v.gunduzPersonel, i, 'gunduz12', '12:00-00:00')}</td>`;
        }
        const izinliler = marketIzinliler(v);
        const izinliHtml = izinliler.length
            ? izinliler.map(p => `<span class="market-izinli-kayit"><span class="market-izinli-etiket" data-gun="${i}" data-izinli="${esc(p.isim)}">📌 ${esc(p.isim)}</span>${marketDuzenlemeModu ? `<button type="button" class="market-izinli-kaldir-btn" data-gun="${i}" data-izinli="${esc(p.isim)}" aria-label="${esc(p.isim)} iznini kaldır">✖</button>` : ''}</span>`).join('<br>')
            : marketDuzenlemeModu ? '' : '—';
        html += `<td style="background:#fdedec;" class="market-izinli-td">${izinliHtml}${marketDuzenlemeModu ? `<br><button type="button" class="market-izinli-sec-btn" data-gun="${i}">➕ İzinli seç / ekle</button>` : ''}${marketIzinliler(v).length && !marketUcVardiyaTam(v) ? `<br><button type="button" class="market-odunc-btn" data-gun="${i}">➕ Benzinlikten ödünç ekle</button>` : ''}</td></tr>`;
    });
    $('marketTabloAlan').innerHTML = `<div class="basarili" style="margin-bottom:10px">${esc(marketSaatOzeti(vardiyalar))}</div>` + html + `</tbody></table>`;
    document.querySelectorAll('.market-odunc-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const gun = btn.dataset.gun;
            if (!marketDuzenlemeModu) marketDuzenlemeModunuAc();
            const guncelBtn = document.querySelector(`.market-odunc-btn[data-gun="${gun}"]`);
            if (guncelBtn) marketOduncEkleDropdown(guncelBtn);
        });
    });
    if (!marketDuzenlemeModu) return;
    document.querySelectorAll('.market-personel-etiket').forEach(span => {
        span.style.cursor = 'pointer';
        span.addEventListener('click', (e) => { e.stopPropagation(); marketAcDropdown(span); });
    });
    document.querySelectorAll('.market-izinli-etiket').forEach(el => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', (e) => { e.stopPropagation(); marketIzinliSecimDropdown(el); });
    });
    document.querySelectorAll('.market-izinli-sec-btn').forEach(btn => {
        btn.addEventListener('click', (e) => { e.stopPropagation(); marketIzinliSecimDropdown(btn); });
    });
    document.querySelectorAll('.market-izinli-kaldir-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            marketIzinliDegistir(parseInt(btn.dataset.gun), null, btn.dataset.izinli);
        });
    });
}

// Verilen günün komşu günlerle saat bazlı dinlenme kontrolü; ihlal metni ya da null
function marketDinlenmeIhlali(gun, oncekiDonemVardiyasi = {}) {
    const oncekiDonem = Object.keys(oncekiDonemVardiyasi).length
        ? oncekiDonemVardiyasi
        : marketOncekiDonemVardiyasiBul(marketVardiyalarGuncel[0]?.tarih);
    for (const g of [gun, gun + 1]) {
        if (g < 0 || g >= marketVardiyalarGuncel.length) continue;
        const onceki = g === 0
            ? oncekiDonem
            : marketOncekiVardiyalar(marketVardiyalarGuncel[g - 1]);
        const bugunku = marketOncekiVardiyalar(marketVardiyalarGuncel[g]);
        for (const [isim, k] of Object.entries(bugunku)) {
            if (!dinlenmeYeterli(onceki[isim], k)) return `${isim} için ${tarihEtiketi(marketVardiyalarGuncel[g].tarih)} günü dinlenme ${dinlenmeSaati(onceki[isim], k)} saat (en az ${MIN_DINLENME_SAATI}).`;
        }
    }
    return null;
}

function marketSaatOzeti(vardiyalar) {
    const t = {};
    marketKalici().forEach(p => t[p.isim] = 0);
    for (const v of vardiyalar) {
        const alanlar = marketAlanlari(v);
        for (const [k, arr] of Object.entries(alanlar)) {
            for (const p of arr) {
                if (!p) continue;
                const ad = p.odunc ? `${p.isim} (ödünç)` : p.isim;
                t[ad] = (t[ad] || 0) + vardiyaSuresi(k);
            }
        }
    }
    return '⏱️ Toplam çalışma saati: ' + Object.entries(t).map(([i, h]) => `${i}: ${h} saat`).join(' | ');
}

function marketDegisti(mesaj) {
    marketTaslak = true;
    marketTabloyuGoster(marketVardiyalarGuncel);
    $('marketKaydetBtn').style.display = 'inline-block';
    mesajGoster('marketKontrolMesaji', 'uyari', mesaj);
}

function marketAlanlari(v) {
    return v.tip === "normal"
        ? { gece8: v.gece8 || [null], sabah8: v.sabah8 || [null], aksam8: v.aksam8 || [null] }
        : { gece12: [v.gecePersonel], gunduz12: [v.gunduzPersonel] };
}

function marketUcVardiyaTam(v) {
    return v?.tip === 'normal'
        && ['gece8', 'sabah8', 'aksam8'].every(slot => !!v[slot]?.[0]);
}

function marketGunDogrula(gun, v) {
    const onceki = gun === 0
        ? marketOncekiDonemVardiyasiBul(v.tarih)
        : marketOncekiVardiyalar(marketVardiyalarGuncel[gun - 1]);
    const yarin = marketOncekiVardiyalar(marketVardiyalarGuncel[gun + 1]);
    const isimler = new Set();
    const izinliIsimleri = new Set(marketIzinliler(v).map(p => p.isim));
    for (const [slot, kisiler] of Object.entries(marketAlanlari(v))) {
        const p = kisiler[0];
        if (!p) continue;
        if (isimler.has(p.isim) || izinliIsimleri.has(p.isim)) return 'Bir personel aynı gün birden fazla yerde olamaz.';
        isimler.add(p.isim);
        const izinDonusu = oncekiGunIzinDonusuMu(
            p.isim, v.tarih,
            benzinlikGununuBul(gunEkle(v.tarih, -1)),
            gun > 0 ? marketVardiyalarGuncel[gun - 1] : marketGununuBul(gunEkle(v.tarih, -1))
        );
        if (slot.startsWith('gece') && izinDonusu) return `${p.isim} izin dönüşü 00:00'da başlayan vardiyaya yazılamaz.`;
        if (p.gecici && !geciciMusait(p, v.tarih)) return `${p.isim} bu tarihte çalışmaya müsait değil.`;
        if (!marketIzinDonusuYetkin(p, slot.startsWith('gece') ? 'gece' : 'gunduz', izinDonusu)) return `${p.isim} bu vardiya için yetkin değil.`;
        if (!ortakHaftaVardiyaYapabilir(p.isim, v.tarih)) return `${p.isim} bu hafta 6 gün çalışmış; haftalık izinini korumak için bu vardiyaya eklenemez.`;
        if (!dinlenmeYeterli(onceki[p.isim], slot) || !dinlenmeYeterli(slot, yarin[p.isim])) return `${p.isim} için komşu günlerle en az ${MIN_DINLENME_SAATI} saat dinlenme sağlanamıyor.`;
        if (p.odunc) {
            const neden = benzinlikCakisma(p.isim, v.tarih, slot);
            if (neden) return `${p.isim}: ${neden}.`;
        }
    }
    return null;
}

function marketSlotYaz(v, slot, kisi) {
    if (v.tip === 'normal') v[slot] = [kisi];
    else if (slot === 'gece12') v.gecePersonel = kisi;
    else v.gunduzPersonel = kisi;
}

function marketVardiyaYenidenKur(gun, izinliler, ekle = [], cikar = []) {
    const v = marketVardiyalarGuncel[gun];
    const onceki = gun === 0
        ? marketOncekiDonemVardiyasiBul(v.tarih)
        : marketOncekiVardiyalar(marketVardiyalarGuncel[gun - 1]);
    const yarin = marketOncekiVardiyalar(marketVardiyalarGuncel[gun + 1]);
    const yeniIzinliIsimleri = new Set(izinliler.map(p => p.isim));
    const eskiIzinliIsimleri = new Set(marketIzinliler(v).map(p => p.isim));
    const cikarIsimleri = new Set(cikar.map(p => p.isim));
    const mevcutlar = Object.values(marketAlanlari(v)).flat().filter(Boolean);
    const calisanlar = mevcutlar.filter(p => !p.odunc || !cikarIsimleri.has(p.isim))
        .filter(p => !yeniIzinliIsimleri.has(p.isim));
    for (const isim of eskiIzinliIsimleri) {
        if (yeniIzinliIsimleri.has(isim) || calisanlar.some(p => p.isim === isim)) continue;
        const geriDonen = marketPersoneller.find(p => p.isim === isim);
        if (geriDonen) calisanlar.push(geriDonen);
    }
    const geciciler = marketPersoneller.filter(p => p.gecici && geciciMusait(p, v.tarih)
        && !yeniIzinliIsimleri.has(p.isim) && !calisanlar.some(x => x.isim === p.isim));
    while (calisanlar.length < 3 && geciciler.length) calisanlar.push(geciciler.shift());
    calisanlar.push(...ekle.filter(p => !yeniIzinliIsimleri.has(p.isim)));
    const benzersizCalisanlar = [...new Map(calisanlar.filter(p => !cikarIsimleri.has(p.isim))
        .map(p => [p.isim, p])).values()];
    const oncekiBenzinGun = benzinlikGununuBul(gunEkle(v.tarih, -1));
    const izinDonusleri = new Set(marketPersoneller
        .filter(p => oncekiGunIzinDonusuMu(p.isim, v.tarih, oncekiBenzinGun,
            gun > 0 ? marketVardiyalarGuncel[gun - 1] : onceki))
        .map(p => p.isim));
    const kisit = (p, slot) => !(slot.startsWith('gece') && izinDonusleri.has(p.isim))
        && dinlenmeYeterli(slot, yarin[p.isim])
        && (!p.odunc || !benzinlikCakisma(p.isim, v.tarih, slot));
    let yeni;
    if (benzersizCalisanlar.length >= 2) {
        yeni = marketGunuKur(v.tarih, benzersizCalisanlar, izinliler[0] || null, onceki,
            marketSayac(), kisit, true, izinDonusleri);
    } else {
        const p = benzersizCalisanlar[0] || null;
        let gecePersonel = null, gunduzPersonel = null;
        if (p) {
            if (marketYetkin(p, 'gece') && !izinDonusleri.has(p.isim)
                && dinlenmeYeterli(onceki[p.isim], 'gece12') && kisit(p, 'gece12')) gecePersonel = p;
            else if (marketIzinDonusuYetkin(p, 'gunduz', izinDonusleri.has(p.isim))
                && dinlenmeYeterli(onceki[p.isim], 'gunduz12') && kisit(p, 'gunduz12')) gunduzPersonel = p;
            else return null;
        }
        yeni = { tarih: v.tarih, tip: 'izin_gunu', gecePersonel, gunduzPersonel, izinli: izinliler[0] || null };
    }
    if (!yeni) return null;
    marketIzinlileriYaz(yeni, izinliler);
    return yeni;
}

function marketVardiyaKisiDegistir(gun, slot, kisi) {
    const v = marketVardiyalarGuncel[gun];
    const alanlar = marketAlanlari(v);
    const eski = alanlar[slot][0];
    const digerSlot = Object.keys(alanlar).find(k => k !== slot && alanlar[k][0]?.isim === kisi.isim);
    const yeni = { ...v };
    let izinliler = marketIzinliler(v);
    if (digerSlot) {
        marketSlotYaz(yeni, digerSlot, eski);
    } else if (izinliler.some(p => p.isim === kisi.isim)) {
        izinliler = izinliler.filter(p => p.isim !== kisi.isim);
        if (eski && !eski.gecici && !eski.odunc) izinliler.push(eski);
    } else if (eski && !eski.gecici && !eski.odunc) {
        izinliler.push(eski);
    }
    if (eski?.odunc && !digerSlot && !confirm(`${eski.isim} ödünç vardiyasından çıkarılsın mı?`)) return;
    marketSlotYaz(yeni, slot, kisi);
    marketIzinlileriYaz(yeni, izinliler);
    const hata = marketGunDogrula(gun, yeni);
    if (hata) { alert('Değişiklik yapılamadı: ' + hata); return; }
    marketVardiyalarGuncel[gun] = yeni;
    marketDegisti('✏️ Vardiya değiştirildi. Onaylayın.');
}

function marketAcDropdown(span) {
    if (!marketDuzenlemeModu) return;
    const gun = parseInt(span.dataset.gun);
    const slot = span.dataset.vardiya;
    const v = marketVardiyalarGuncel[gun];
    const eski = marketAlanlari(v)[slot][0];
    const secenekler = [];
    if (eski?.odunc) secenekler.push({ metin: `↩ ${eski.isim} ödünç kaydını kaldır`, islem: () => marketOduncKaldir(gun, eski.isim) });
    const adaylar = [...marketPersoneller, ...Object.values(marketAlanlari(v)).flat().filter(p => p?.odunc)]
        .filter(p => p && p.isim !== eski?.isim && (!p.gecici || geciciMusait(p, v.tarih)));
    adaylar.forEach(p => secenekler.push({
        metin: `🔄 ${p.isim}${p.gecici ? ' (geçici)' : p.odunc ? ' (ödünç)' : ''}`,
        islem: () => marketVardiyaKisiDegistir(gun, slot, p)
    }));
    menuAc(span, secenekler, 'market-personel-dropdown');
}

// Ek personel eklenen günü, ek personel olmadan yeniden kurar
function marketOduncKaldir(gun, isim = null) {
    const v = marketVardiyalarGuncel[gun];
    const cikar = Object.values(marketAlanlari(v)).flat().filter(p => p?.odunc && (!isim || p.isim === isim));
    const yeni = marketVardiyaYenidenKur(gun, marketIzinliler(v), [], cikar);
    if (!yeni) { alert('Ödünç personel kaldırılamadı: kalan personel için komşu günlerle uyumlu vardiya bulunamadı.'); return; }
    if (!marketUcVardiyaTam(yeni)) {
        alert('Bu personel kaldırılırsa market üç kişilik vardiya koşulunu kaybeder. Önce yerine başka bir market personeli veya uygun benzinlik yedeği ekleyin.');
        return;
    }
    marketVardiyalarGuncel[gun] = yeni;
    marketDegisti('✏️ Ödünç personel kaldırıldı. Onaylayın.');
}

function marketOduncYerlesimi(gun, p) {
    const v = marketVardiyalarGuncel[gun];
    if (!personelJokerMi(p)) return null;
    if (marketVardiyalarGuncel.some((vardiya, indeks) => indeks !== gun
        && Object.values(marketAlanlari(vardiya)).flat().some(kisi => kisi?.odunc && kisi.isim === p.isim))) return null;
    if (!benzinlikYedekMi(p.isim, v.tarih)) return null;
    if (ortakCalismaGunuSayisi(p.isim, v.tarih) >= 6) return null;
    const odunc = {
        isim: p.isim, cinsiyet: p.cinsiyet, aktif: personelAktifMi(p), yetkinlik: p.marketYetkinlik || 'ikisi_de',
        joker: true, marketGorevli: true, odunc: true
    };
    if (Object.values(marketAlanlari(v)).flat().some(x => x?.isim === p.isim)) return null;
    const yeni = marketVardiyaYenidenKur(gun, marketIzinliler(v), [odunc]);
    if (!yeni || marketGunDogrula(gun, yeni)) return null;
    return yeni;
}

function marketOduncAdaylari(gun) {
    const tarih = marketVardiyalarGuncel[gun]?.tarih;
    return personeller.filter(p => personelJokerMi(p)
        && !marketPersoneller.some(m => m.isim === p.isim))
        .map(p => ({ p, vardiya: marketOduncYerlesimi(gun, p) }))
        .filter(x => x.vardiya)
        .sort((a, b) => ortakCalismaSaatleri(a.p.isim, tarih) - ortakCalismaSaatleri(b.p.isim, tarih)
            || ortakCalismaGunuSayisi(a.p.isim, tarih) - ortakCalismaGunuSayisi(b.p.isim, tarih)
            || a.p.isim.localeCompare(b.p.isim, 'tr'));
}

// Market izin gününü uygun benzinlik personeliyle 3 kişilik 8 saatlik düzene tamamlar
function marketOduncEkleDropdown(btn) {
    const gun = parseInt(btn.dataset.gun);
    const v = marketVardiyalarGuncel[gun];
    const benzinGunuVar = vardiyalarGuncel.some(b => tarihAnahtar(b.tarih) === tarihAnahtar(v.tarih));
    if (!benzinGunuVar) {
        alert('Önce seçilen gün için benzinlik vardiyası oluşturun; yalnız o gün benzinlikte yedek olan personel ödünç alınabilir.');
        return;
    }
    const adaylar = marketOduncAdaylari(gun);
    if (!adaylar.length) { alert('Bu gün için benzinlikte yedek görünen ve yetkinlik/dinlenme koşullarına uygun ödünç personel bulunamadı.'); return; }
    menuAc(btn, adaylar.map(({ p }) => ({
        metin: `➕ ${p.isim} (benzinlik)`,
        islem: () => marketOduncEkle(gun, p)
    })), 'market-personel-dropdown');
}

function marketOduncEkle(gun, p) {
    const yeni = marketOduncYerlesimi(gun, p);
    if (!yeni) { alert(`${p.isim} için çakışmasız vardiya bulunamadı.`); return; }
    marketVardiyalarGuncel[gun] = yeni;
    marketDegisti(`✏️ ${p.isim} benzinlikten markete ödünç eklendi. Onaylayın.`);
}

function marketIzinliSecimDropdown(el) {
    const gun = parseInt(el.dataset.gun);
    const mevcutIsim = el.dataset.izinli || null;
    const mevcutIzinliler = marketIzinliler(marketVardiyalarGuncel[gun]);
    const secenekler = marketKalici().filter(p => p.isim !== mevcutIsim
        && !mevcutIzinliler.some(i => i.isim === p.isim)).map(p => ({
        metin: `📌 ${p.isim} (izinli yap)`,
        islem: () => marketIzinliDegistir(gun, p.isim, mevcutIsim)
    }));
    if (mevcutIsim) secenekler.push({
        metin: '❌ Bu izinliyi kaldır',
        islem: () => marketIzinliDegistir(gun, null, mevcutIsim)
    });
    menuAc(el, secenekler, 'market-personel-dropdown');
}

function marketIzinliDegistir(gun, yeniIzinliIsim, eskiIzinliIsim = undefined) {
    const v = marketVardiyalarGuncel[gun];
    const izinli = yeniIzinliIsim ? marketKalici().find(p => p.isim === yeniIzinliIsim) : null;
    if (yeniIzinliIsim && !izinli) { alert('Seçilen kalıcı personel bulunamadı.'); return; }
    const oncekiler = marketIzinliler(v);
    const hedefIsim = eskiIzinliIsim === undefined ? v.izinli?.isim || null : eskiIzinliIsim;
    let izinliler = oncekiler.filter(p => p.isim !== hedefIsim);
    if (izinli && !izinliler.some(p => p.isim === izinli.isim)) izinliler.push(izinli);
    if (izinliler.length > 2) {
        alert('Aynı gün markette en fazla iki kalıcı personel izinli olabilir.');
        return;
    }
    const yeni = marketVardiyaYenidenKur(gun, izinliler);
    if (!yeni) { alert('İzinli değiştirilemedi: yetkinlik ve dinlenme koşullarına uygun vardiya bulunamadı.'); return; }
    marketVardiyalarGuncel[gun] = yeni;
    if (!marketUcVardiyaTam(yeni) && marketIzinliler(yeni).length) {
        const aday = marketOduncAdaylari(gun)[0];
        if (aday) marketVardiyalarGuncel[gun] = aday.vardiya;
        else alert('Üçüncü personel henüz uygun değil. Market çizelgesi 3 kişiyle tamamlanmadan kaydedilemez; benzinlikten ödünç eklemeyi deneyin.');
    }
    marketDegisti('✏️ İzinli personel değiştirildi. Onaylayın.');
}

async function marketTakvimOlustur(zorla = false, acilisKaydi = null, kayitBekleniyor = false) {
    const { hafta, baslangic } = marketParametreleri();
    if (zorla !== true && zorla !== 'kullanici') {
        const kayitli = acilisKaydi || await takvimOku("guzelel_market_takvim", "market_takvimler", baslangic, hafta);
        const v = Array.isArray(kayitli) && kayitli.length ? marketNormalize(kayitli) : null;
        if (v) {
            if (marketDuzenlemeModu) marketDuzenlemeModunuKapat();
            marketVardiyalarGuncel = v;
            marketSonBaslangic = baslangic; marketSonHafta = hafta;
            marketTaslak = false;
            marketTabloyuGoster(v);
            $('marketTabloWrapper').style.display = 'block';
            const eksik = v.some(gun => [...marketIzinliler(gun), ...Object.values(marketAlanlari(gun)).flat()]
                .some(p => p && !(p.odunc ? personelBul(p.isim) : marketPersoneller.some(m => m.isim === p.isim))));
            const ucuncuEksik = v.filter(gun => !marketUcVardiyaTam(gun)).length;
            const mesaj = eksik
                ? '⚠️ Kayıtlı market çizelgesi korundu; listeden silinen personel içeriyor. Çizelgeyi gözden geçirin.'
                : ucuncuEksik
                    ? `⚠️ Kayıtlı çizelge korundu; ${ucuncuEksik} günde üç kişi yok. 3 kişilik vardiya için benzinlikle birlikte yeniden oluşturun.`
                    : '✅ Kayıtlı market takvimi yüklendi.';
            mesajGoster('marketKontrolMesaji', eksik || ucuncuEksik ? 'uyari' : 'basarili', mesaj);
            return;
        }
        if (kayitli || kayitBekleniyor) {
            $('marketTabloWrapper').style.display = 'block';
            mesajGoster('marketKontrolMesaji', 'uyari', '⚠️ Kayıtlı market çizelgesi okunamadı; kayıt silinmedi. Yeniden oluşturmak için ilgili düğmeyi kullanın.');
            return;
        }
    }
    const sonuc = marketVardiyaOlustur(hafta, baslangic);
    if (sonuc.hata) {
        if (!marketVardiyalarGuncel.length) $('marketTabloWrapper').style.display = 'none';
        // Sayfa açılışında personel eksikse sessizce bekler; kullanıcı butona bastıysa uyarılır.
        if (marketPersoneller.length === 3 || zorla === 'kullanici') alert(sonuc.hata);
        return;
    }
    if (sonuc.vardiyalar.some(v => !marketUcVardiyaTam(v))) {
        $('marketTabloWrapper').style.display = 'none';
        mesajGoster('marketKontrolMesaji', 'uyari', 'Market vardiyası 3 kişiyle tamamlanamadı. Marketi benzinlik çizelgesiyle birlikte oluşturup uygun yedekleri ekleyin.');
        if (zorla === 'kullanici') alert('Market vardiyası üç kişiyle tamamlanmadan oluşturulmadı. Benzinlik vardiyasıyla birlikte ortak oluşturmayı kullanın.');
        return;
    }
    if (marketDuzenlemeModu) marketDuzenlemeModunuKapat();
    marketVardiyalarGuncel = sonuc.vardiyalar;
    marketSonBaslangic = baslangic; marketSonHafta = hafta;
    marketIzinGunleriniUygula(sonuc.izinGunleri);
    marketPersonelListesiniGoster();
    await veriKaydet();
    marketTaslak = true;
    marketTabloyuGoster(marketVardiyalarGuncel);
    $('marketTabloWrapper').style.display = 'block';
    const atanmayanlar = marketAtanmayanGeciciler(marketVardiyalarGuncel);
    const mesaj = atanmayanlar.length
        ? `⚠️ ${atanmayanlar.join(', ')} vardiyaya yazılmadı: bu takvimde uygun izin günü bulunmadı.`
        : '✅ Market vardiyaları oluşturuldu. Kaydetmek için Düzenle → Onayla.';
    mesajGoster('marketKontrolMesaji', atanmayanlar.length ? 'uyari' : 'basarili', mesaj);
}

function marketDuzenlemeModunuAc() {
    if (!marketVardiyalarGuncel.length) return;
    marketDuzenlemeOncesi = kopya(marketVardiyalarGuncel);
    marketOncekiTaslak = marketTaslak;
    marketDuzenlemeModu = true;
    $('marketDuzenleBtn').style.display = 'none';
    $('marketKaydetBtn').style.display = 'inline-block';
    $('marketIptalBtn').style.display = 'inline-block';
    $('marketDurumText').innerHTML = '✏️ DÜZENLEME MODU – Vardiya personeline veya izinli alanına tıklayın';
    marketTabloyuGoster(marketVardiyalarGuncel);
}

function marketDuzenlemeModunuKapat() {
    marketDuzenlemeModu = false;
    menuKapat();
    $('marketDuzenleBtn').style.display = 'inline-block';
    $('marketKaydetBtn').style.display = 'none';
    $('marketIptalBtn').style.display = 'none';
    $('marketDurumText').innerHTML = '📋 Market Vardiyası';
    marketTabloyuGoster(marketVardiyalarGuncel);
}

function marketKayitVerisi() {
    return marketVardiyalarGuncel.map(v => v.tip === "normal"
        ? { tip: "normal", tarih: v.tarih.toISOString(), gece8: v.gece8, sabah8: v.sabah8, aksam8: v.aksam8, izinli: v.izinli, ekIzinliler: v.ekIzinliler || [] }
        : { tip: "izin_gunu", tarih: v.tarih.toISOString(), gecePersonel: v.gecePersonel, gunduzPersonel: v.gunduzPersonel, izinli: v.izinli, ekIzinliler: v.ekIzinliler || [] });
}

async function marketTakvimiKaydet() {
    const { hafta, baslangic } = marketSonBaslangic && marketSonHafta
        ? { hafta: marketSonHafta, baslangic: marketSonBaslangic } : marketParametreleri();
    const veri = marketKayitVerisi();
    const takvimBulutta = await takvimKaydet("guzelel_market_takvim", "market_takvimler", baslangic, hafta, veri);
    const sonBulutta = await sonTakvimKaydet('guzelel_market_son_kayit', 'market_takvimler', baslangic, hafta, veri);
    return takvimBulutta && sonBulutta;
}

async function marketDegisiklikleriKaydet() {
    const eksik = marketVardiyalarGuncel.find(v => Object.values(marketAlanlari(v)).some(kisiler => !kisiler[0]));
    if (eksik) {
        alert(`${tarihEtiketi(eksik.tarih)} günü boş vardiya var. İzinlileri benzinlik yedekleriyle kapatmadan kaydedemezsiniz.`);
        return;
    }
    const ucuncuEksik = marketVardiyalarGuncel.find(v => !marketUcVardiyaTam(v));
    if (ucuncuEksik) {
        alert(`${tarihEtiketi(ucuncuEksik.tarih)} günü üç kişilik 8 saatlik vardiyaya tamamlanmadan market çizelgesi kaydedilemez.`);
        return;
    }
    const bulutta = await marketTakvimiKaydet();
    marketTaslak = false;
    marketDuzenlemeModunuKapat();
    mesajGoster('marketKontrolMesaji', bulutta && db ? 'basarili' : 'uyari',
        bulutta && db ? '✅ Değişiklikler onaylandı ve kaydedildi.' : '⚠️ Çizelge bu tarayıcıya kaydedildi, ancak buluta kaydedilemedi.');
}

async function marketDegisiklikleriIptal() {
    if (marketDuzenlemeOncesi) {
        marketVardiyalarGuncel = kopya(marketDuzenlemeOncesi).map(v => ({ ...v, tarih: new Date(v.tarih) }));
        marketTaslak = marketOncekiTaslak;
    }
    marketDuzenlemeModunuKapat();
    mesajGoster('marketKontrolMesaji', 'uyari', '🔄 İptal edildi.');
}

// ============ BAŞLATMA ============
async function donemSec(isMarket, yenidenOlustur) {
    const taslak = isMarket ? marketTaslak || marketDuzenlemeModu : benzinTaslak || duzenlemeModu;
    if (taslak && !confirm('Mevcut çizelgede kaydedilmemiş değişiklikler var. Başka bir çizelgeye geçerseniz bunlar kaybolur. Devam edilsin mi?')) return;
    const { baslangic, adet } = isMarket
        ? { baslangic: marketParametreleri().baslangic, adet: marketParametreleri().hafta }
        : { baslangic: benzinlikParametreleri().baslangic, adet: benzinlikParametreleri().gunSayisi };
    let kayit;
    try {
        kayit = await takvimOku(isMarket ? 'guzelel_market_takvim' : 'guzelel_takvim',
            isMarket ? 'market_takvimler' : 'takvimler', baslangic, adet, true);
    } catch (e) {
        alert('Seçilen dönem buluttan kontrol edilemedi. Mevcut çizelge korunuyor; bağlantıyı kontrol edip tekrar deneyin.');
        return;
    }
    if (!yenidenOlustur) {
        if (!kayit) { alert('Seçilen başlangıç tarihi ve süre için kayıtlı çizelge bulunamadı. Mevcut çizelge korunuyor.'); return; }
        if (isMarket) await marketTakvimOlustur(false, kayit);
        else await takvimOlustur(false, kayit);
        return;
    }
    if (kayit && !confirm('Bu tarih ve süre için kayıtlı bir çizelge var. Yeni çizelge oluşturulabilir; ancak Onayla ile kaydederseniz bu dönemin eski kaydının üzerine yazılır. Devam edilsin mi?')) return;
    if (isMarket) await marketTakvimOlustur('kullanici');
    else await takvimOlustur(true);
}

function olaylariBagla() {
    $('ekleBtn').addEventListener('click', personelEkle);
    $('izinEkleBtn').addEventListener('click', izinEkle);
    $('kuralEkleBtn').addEventListener('click', kuralEkle);
    $('ortakTakvimOlusturBtn').addEventListener('click', ortakTakvimOlustur);
    $('ortakTakvimYukleBtn').addEventListener('click', ortakTakvimYukle);
    $('excelIndirBtn').addEventListener('click', excelIndir);
    $('whatsappBtn').addEventListener('click', whatsappPaylas);
    $('duzenleBtn').addEventListener('click', duzenlemeModunuAc);
    $('kaydetBtn').addEventListener('click', degisiklikleriOnayla);
    $('iptalBtn').addEventListener('click', degisiklikleriIptal);
    $('printBtn').addEventListener('click', () => window.print());
    window.addEventListener('beforeprint', yazdirmaOlceginiAyarla);
    window.addEventListener('afterprint', () => {
        document.querySelector('.container')?.style?.removeProperty('--print-zoom');
    });
    $('sifirlaBtn').addEventListener('click', sifirlaTumDegisiklikler);

    $('marketEkleBtn').addEventListener('click', marketPersonelEkle);
    $('marketDuzenleBtn').addEventListener('click', marketDuzenlemeModunuAc);
    $('marketKaydetBtn').addEventListener('click', marketDegisiklikleriKaydet);
    $('marketIptalBtn').addEventListener('click', marketDegisiklikleriIptal);

    $('marketKadro').addEventListener('change', function () {
        const gecici = this.value === 'gecici';
        $('marketGeciciAlan').style.display = gecici ? 'inline-flex' : 'none';
        $('marketIzinTercihiAlan').style.display = gecici ? 'none' : 'inline-flex';
    });
    $('kuralTipi').addEventListener('change', function () {
        $('personelSecimDiv').style.display = this.value === 'personel' ? 'block' : 'none';
    });
}

async function baslat() {
    db = window.db; doc = window.doc; setDoc = window.setDoc; getDoc = window.getDoc;
    collection = window.collection; getDocs = window.getDocs;
    olaylariBagla();
    $('baslangicTarihi').value = tarihAnahtar(bugun());
    $('marketBaslangicTarihi').value = tarihAnahtar(bugun());
    await veriYukle();
    let [benzinKaydi, marketKaydi] = await Promise.all([
        sonTakvimOku('guzelel_benzinlik_son_kayit', 'takvimler'),
        sonTakvimOku('guzelel_market_son_kayit', 'market_takvimler')
    ]);
    const benzinEskiKayit = !benzinKaydi;
    const marketEskiKayit = !marketKaydi;
    if (benzinEskiKayit) benzinKaydi = eskiTakvimDonemi('guzelel_takvim', 90);
    if (marketEskiKayit) marketKaydi = eskiTakvimDonemi('guzelel_market_takvim', 12);
    if (benzinKaydi?.baslangic && benzinKaydi?.adet >= 1 && benzinKaydi.adet <= 90) {
        $('baslangicTarihi').value = benzinKaydi.baslangic;
        $('gunSayisi').value = benzinKaydi.adet;
    }
    const marketHafta = marketKaydi?.adet || marketKaydi?.hafta;
    if (marketKaydi?.baslangic && marketHafta >= 1 && marketHafta <= 12) {
        $('marketBaslangicTarihi').value = marketKaydi.baslangic;
        $('marketHaftaSayisi').value = marketHafta;
    }
    personelListesiniGoster();
    izinListesiniGoster();
    kuralListesiniGoster();
    marketPersonelListesiniGoster();
    // Önce market: ödünç verilen personel benzinlik dağılımında dikkate alınır
    await marketTakvimOlustur(false, marketKaydi?.veri || null, !!marketKaydi && marketKaydi.veri !== null);
    await takvimOlustur(benzinKaydi?.veri === null, benzinKaydi?.veri || null, !!benzinKaydi && benzinKaydi.veri !== null);
    if (benzinEskiKayit && benzinKaydi && vardiyalarGuncel.length) {
        mesajGoster('kontrolMesaji', 'uyari', '⚠️ Eski kayıtlarda kaydetme sırası bulunmadığından başlangıcı en yeni dönem açıldı. Doğruysa Düzenle → Onayla ile son kayıt olarak kaydedin.');
    }
    if (marketEskiKayit && marketKaydi && marketVardiyalarGuncel.length) {
        $('marketKontrolMesaji').innerHTML += `<div class="uyari">⚠️ Eski kayıtlarda kaydetme sırası bulunmadığından başlangıcı en yeni dönem açıldı. Doğruysa Düzenle → Onayla ile son kayıt olarak kaydedin.</div>`;
    }
}

// Firebase modülü 'load' olayından önce yüklenir; yüklenemese bile yerel veriyle çalışılır.
window.addEventListener('load', baslat);
