const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function uygulama() {
    const mesajlar = [];
    const elemanlar = new Map();
    const context = vm.createContext({
        document: {
            getElementById(id) {
                if (!elemanlar.has(id)) elemanlar.set(id, { innerHTML: '', style: {} });
                return elemanlar.get(id);
            },
            querySelectorAll: () => []
        },
        window: { addEventListener() {} }, console,
        alert: mesaj => mesajlar.push(mesaj),
        confirm: () => true
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), context);
    vm.runInContext(`
        marketPersoneller = ['A', 'B', 'C'].map((isim, i) => ({
            isim, izinGunu: i + 1, cinsiyet: 'E', yetkinlik: 'ikisi_de'
        }));
        const tarih = new Date(2026, 10, 18);
        marketVardiyalarGuncel = [{
            tarih, tip: 'normal', gece8: [marketPersoneller[0]],
            sabah8: [marketPersoneller[1]], aksam8: [marketPersoneller[2]], izinli: null
        }];
    `, context);
    return { context, mesajlar, elemanlar };
}

test('normal günde izinli seçilir ve daha sonra kaldırılır', () => {
    const { context, elemanlar } = uygulama();
    vm.runInContext('marketDuzenlemeModunuAc()', context);
    assert.match(elemanlar.get('marketTabloAlan').innerHTML, /İzinli seç/);
    vm.runInContext("marketIzinliDegistir(0, 'A')", context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'izin_gunu');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].izinli.isim', context), 'A');
    vm.runInContext('marketIzinliDegistir(0, null)', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'normal');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].izinli', context), null);
});

test('birden fazla market izni geçici personelle 3 vardiyada tutulup kayda uyumlu olur', () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketPersoneller.push(
            {isim:'G1', cinsiyet:'E', yetkinlik:'ikisi_de', gecici:true, baslangic:'2026-11-18', bitis:'2026-11-18'},
            {isim:'G2', cinsiyet:'E', yetkinlik:'ikisi_de', gecici:true, baslangic:'2026-11-18', bitis:'2026-11-18'}
        );
        marketIzinliDegistir(0, 'A');
        marketIzinliDegistir(0, 'B', null);
    `, context);
    assert.equal(vm.runInContext('marketIzinliler(marketVardiyalarGuncel[0]).map(p => p.isim).join(",")', context), 'A,B');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'normal');
    assert.equal(vm.runInContext('Object.values(marketAlanlari(marketVardiyalarGuncel[0])).flat().filter(Boolean).length', context), 3);
    context.roundTrip = vm.runInContext('marketNormalize(marketKayitVerisi())', context);
    assert.equal(vm.runInContext('marketIzinliler(roundTrip[0]).map(p => p.isim).join(",")', context), 'A,B');
});

test('eksik vardiya, yedekle tamamlanmadan kaydedilmez', async () => {
    const { context, mesajlar } = uygulama();
    vm.runInContext("marketIzinliDegistir(0, 'A'); marketIzinliDegistir(0, 'B', null)", context);
    await vm.runInContext('marketDegisiklikleriKaydet()', context);
    assert.match(mesajlar.at(-1), /boş vardiya var/);
});

test('market çizelgesi 3 kişilik vardiyaya tamamlanmadan kaydedilmez', async () => {
    const { context, mesajlar } = uygulama();
    vm.runInContext("marketIzinliDegistir(0, 'A')", context);
    await vm.runInContext('marketDegisiklikleriKaydet()', context);
    assert.match(mesajlar.at(-1), /üç kişilik 8 saatlik vardiyaya tamamlanmadan/);
});

test('eski kayıtlı market dönemi başlangıç tarihiyle bulunur', () => {
    const { context } = uygulama();
    const values = new Map();
    context.localStorage = {
        getItem: key => values.get(key) || null,
        setItem: (key, value) => values.set(key, value),
        get length() { return values.size; },
        key: index => [...values.keys()][index] || null
    };
    vm.runInContext("localStorage.setItem('guzelel_market_takvim_2026-10-12_3', JSON.stringify([{tip:'normal'}]))", context);
    assert.equal(vm.runInContext("eskiTakvimDonemi('guzelel_market_takvim', 12).baslangic", context), '2026-10-12');
    assert.equal(vm.runInContext("eskiTakvimDonemi('guzelel_market_takvim', 12).adet", context), 3);
});

test('vardiyadaki kişi, diğer vardiyadaki veya izinli personelle değiştirilebilir', () => {
    const { context } = uygulama();
    vm.runInContext("marketVardiyaKisiDegistir(0, 'gece8', marketPersoneller[1])", context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', context), 'B');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].sabah8[0].isim', context), 'A');
    vm.runInContext("marketIzinliDegistir(0, 'A'); marketVardiyaKisiDegistir(0, 'gece12', marketPersoneller[0])", context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].gecePersonel.isim', context), 'A');
    assert.notEqual(vm.runInContext('marketVardiyalarGuncel[0].izinli.isim', context), 'A');
    assert.ok(vm.runInContext('marketNormalize(marketKayitVerisi())', context));
});

test('geçici personel yalnız uygun tarihte seçilir ve mevcut izinli korunur', () => {
    const { context, mesajlar } = uygulama();
    vm.runInContext(`
        marketPersoneller.push({isim:'G', cinsiyet:'E', yetkinlik:'ikisi_de', gecici:true, baslangic:'2026-11-18', bitis:'2026-11-18'});
        marketIzinliDegistir(0, 'A');
    `, context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'normal');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].izinli.isim', context), 'A');
    assert.equal(vm.runInContext("Object.values(marketAlanlari(marketVardiyalarGuncel[0])).flat().filter(p => p.isim === 'G').length", context), 1);
    vm.runInContext("marketPersoneller[3].bitis = '2026-11-17'; marketVardiyaKisiDegistir(0, 'gece8', marketPersoneller[3])", context);
    assert.match(mesajlar.at(-1), /müsait değil/);
});

test('yetkinlik ve sonraki gün dinlenme ihlali değişikliği engeller', () => {
    const { context, mesajlar } = uygulama();
    vm.runInContext("marketPersoneller[1].yetkinlik = 'sadece_gunduz'; marketVardiyaKisiDegistir(0, 'gece8', marketPersoneller[1])", context);
    assert.match(mesajlar.at(-1), /yetkin değil/);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', context), 'A');
    vm.runInContext(`
        marketPersoneller[1].yetkinlik = 'ikisi_de';
        marketVardiyalarGuncel.push({tarih:gunEkle(tarih, 1), tip:'normal', gece8:[marketPersoneller[0]], sabah8:[marketPersoneller[1]], aksam8:[marketPersoneller[2]], izinli:null});
        marketVardiyaKisiDegistir(0, 'aksam8', marketPersoneller[0]);
    `, context);
    assert.match(mesajlar.at(-1), /dinlenme/);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].aksam8[0].isim', context), 'C');
});

test('yeni haftanın ilk market vardiyası önceki pazar akşamındaki dinlenmeyi korur', () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketPersoneller.forEach((p, i) => p.izinTercihi = i + 1);
        const oncekiPazar = new Date(2026, 11, 6);
        marketVardiyalarGuncel = [{
            tarih: oncekiPazar, tip: 'normal',
            gece8: [marketPersoneller[0]],
            sabah8: [marketPersoneller[1]],
            aksam8: [marketPersoneller[2]],
            izinli: null
        }];
        const sonuc = marketVardiyaOlustur(1, new Date(2026, 11, 7));
        marketVardiyalarGuncel = sonuc.vardiyalar;
    `, context);

    assert.notEqual(
        vm.runInContext("marketVardiyalarGuncel[0].gecePersonel.isim", context),
        'C',
        'Monday night must not go to the previous Sunday closer C'
    );
    assert.equal(
        vm.runInContext(
            "dinlenmeYeterli('aksam8', marketOncekiVardiyalar(marketVardiyalarGuncel[0]).C)",
            context
        ),
        true
    );
});

test('market vardiyası yetkinlik ve saatlik dinlenme sağlanamazsa geçersiz atama üretmez', () => {
    const { context } = uygulama();
    const sonuc = vm.runInContext(`(() => {
        marketPersoneller[0].yetkinlik = 'sadece_gece';
        marketPersoneller[1].yetkinlik = 'sadece_gunduz';
        marketPersoneller[2].yetkinlik = 'sadece_gunduz';
        return marketGunuKur(new Date(2026, 11, 7), marketPersoneller, null,
            { A: 'aksam8' }, marketSayac());
    })()`, context);
    assert.equal(sonuc, null);
});

test('market vardiyasında pasif personel geceye, aktif personel akşama öncelik alır', () => {
    const { context } = uygulama();
    const sonuc = vm.runInContext(`(() => {
        marketPersoneller[0].aktif = true;
        marketPersoneller[1].aktif = false;
        marketPersoneller[2].aktif = true;
        const sayac = Object.fromEntries(marketPersoneller.map(p =>
            [p.isim, { saat: 0, geceSaat: 0 }]));
        return marketGunuKur(new Date(2026, 11, 7), marketPersoneller, null, {}, sayac);
    })()`, context);
    assert.equal(sonuc.gece8[0].isim, 'B');
    assert.ok(sonuc.aksam8[0].isim !== 'B');
});

test('önceki haftanın tarayıcıya kaydedilmiş vardiyası yeni hafta planına dahil edilir', () => {
    const { context } = uygulama();
    const oncekiKayit = JSON.stringify([{
        tarih: new Date(2026, 11, 6).toISOString(),
        tip: 'normal',
        gece8: [{ isim: 'A' }],
        sabah8: [{ isim: 'B' }],
        aksam8: [{ isim: 'C' }],
        izinli: null
    }]);
    context.localStorage = {
        length: 1,
        key: indeks => indeks === 0 ? 'guzelel_market_takvim_2026-11-30_1' : null,
        getItem: anahtar => anahtar === 'guzelel_market_takvim_2026-11-30_1' ? oncekiKayit : null
    };
    vm.runInContext(`
        marketPersoneller.forEach((p, i) => p.izinTercihi = i + 1);
        marketVardiyalarGuncel = [];
        const sonuc = marketVardiyaOlustur(1, new Date(2026, 11, 7));
        marketVardiyalarGuncel = sonuc.vardiyalar;
    `, context);

    assert.notEqual(
        vm.runInContext("marketVardiyalarGuncel[0].gecePersonel.isim", context),
        'C'
    );
    vm.runInContext(`
        marketVardiyalarGuncel[0] = {
            tarih: new Date(2026, 11, 7), tip: 'izin_gunu',
            gecePersonel: marketPersoneller[2], gunduzPersonel: marketPersoneller[1],
            izinli: marketPersoneller[0]
        };
    `, context);
    assert.match(vm.runInContext('marketDinlenmeIhlali(0)', context), /C için 7 Aralık Pazartesi günü dinlenme 0 saat/);
});

test('market izin dönüşünde gece vardiyası engellenir; pazar izinli personel ertesi gün geceye atanmaz', () => {
    const { context, mesajlar } = uygulama();
    vm.runInContext(`
        marketPersoneller.forEach((p, i) => p.izinTercihi = i + 2);
        const oncekiTarih = new Date(2026, 10, 17);
        const donusTarihi = new Date(2026, 10, 18);
        izinler = [{ personel: 'A', baslangic: '2026-11-17', bitis: '2026-11-17' }];
        const izinDonusleri = new Set(marketPersoneller
            .filter(p => oncekiGunIzinDonusuMu(p.isim, donusTarihi))
            .map(p => p.isim));
        const dogrudan = marketGunuKur(
            donusTarihi, marketPersoneller, null, {}, marketSayac(),
            () => true, false, izinDonusleri
        );
        window.izinDonusuVardiyasi = marketOncekiVardiyalar(dogrudan).A;
        window.yillikIzinDonusu = izinDonusleri.has('A');
        izinler = [];
        marketVardiyalarGuncel = [{
            tarih: oncekiTarih, tip: 'izin_gunu',
            gecePersonel: marketPersoneller[2], gunduzPersonel: marketPersoneller[1],
            izinli: marketPersoneller[0]
        }];
        window.marketOncekiIzinli = oncekiGunIzinDonusuMu(
            'A', donusTarihi, null, marketGununuBul(oncekiTarih)
        );
        const sonuc = marketVardiyaOlustur(1, donusTarihi);
        window.marketIzinDonusu = sonuc.vardiyalar[0];
    `, context);

    assert.notEqual(vm.runInContext('window.izinDonusuVardiyasi', context), 'gece8');
    assert.equal(vm.runInContext('window.yillikIzinDonusu', context), true);
    assert.equal(vm.runInContext('window.marketOncekiIzinli', context), true);
    assert.notEqual(vm.runInContext('window.marketIzinDonusu.gecePersonel?.isim', context), 'A');

    vm.runInContext(`
        marketVardiyalarGuncel = [
            { tarih:new Date(2026, 10, 17), tip:'izin_gunu',
                gecePersonel:marketPersoneller[2], gunduzPersonel:marketPersoneller[1],
                izinli:marketPersoneller[0] },
            { tarih:new Date(2026, 10, 18), tip:'normal',
                gece8:[marketPersoneller[1]], sabah8:[marketPersoneller[0]],
                aksam8:[marketPersoneller[2]], izinli:null }
        ];
        marketDuzenlemeModu = true;
        marketVardiyaKisiDegistir(1, 'gece8', marketPersoneller[0]);
    `, context);
    assert.match(mesajlar.at(-1), /izin dönüşü/);
});

test('gece personelinin gündüz istisnası yalnız seçildiğinde ve izin dönüşünde geçerlidir', () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketPersoneller[0].yetkinlik = 'sadece_gece';
        marketVardiyalarGuncel = [
            { tarih:new Date(2026, 10, 17), tip:'izin_gunu',
              gecePersonel:marketPersoneller[1], gunduzPersonel:marketPersoneller[2], izinli:marketPersoneller[0] },
            { tarih:new Date(2026, 10, 18), tip:'normal', gece8:[marketPersoneller[1]],
              sabah8:[marketPersoneller[0]], aksam8:[marketPersoneller[2]], izinli:null }
        ];
    `, context);
    assert.match(vm.runInContext('marketGunDogrula(1, marketVardiyalarGuncel[1])', context), /yetkin değil/);
    vm.runInContext('marketPersoneller[0].izinDonusuGunduz = true', context);
    assert.equal(vm.runInContext('marketGunDogrula(1, marketVardiyalarGuncel[1])', context), null);
    vm.runInContext(`
        marketVardiyalarGuncel[0].izinli = null;
        marketVardiyalarGuncel[0].gunduzPersonel = marketPersoneller[0];
    `, context);
    assert.match(vm.runInContext('marketGunDogrula(1, marketVardiyalarGuncel[1])', context), /yetkin değil/);
    vm.runInContext(`
        marketVardiyalarGuncel[0].izinli = marketPersoneller[0];
        marketVardiyalarGuncel[0].gunduzPersonel = marketPersoneller[2];
        marketVardiyalarGuncel[1].gece8 = [marketPersoneller[0]];
        marketVardiyalarGuncel[1].sabah8 = [marketPersoneller[1]];
    `, context);
    assert.match(vm.runInContext('marketGunDogrula(1, marketVardiyalarGuncel[1])', context), /izin dönüşü/);
});

test('izin dönüşü istisnası komşu vardiyaların dinlenme kuralını değiştirmez', () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketPersoneller[0].yetkinlik = 'sadece_gece';
        marketPersoneller[0].izinDonusuGunduz = true;
        marketVardiyalarGuncel = [
            { tarih:new Date(2026, 10, 17), tip:'izin_gunu',
              gecePersonel:marketPersoneller[1], gunduzPersonel:marketPersoneller[2], izinli:marketPersoneller[0] },
            { tarih:new Date(2026, 10, 18), tip:'normal', gece8:[marketPersoneller[1]],
              sabah8:[marketPersoneller[2]], aksam8:[marketPersoneller[0]], izinli:null },
            { tarih:new Date(2026, 10, 19), tip:'normal', gece8:[marketPersoneller[0]],
              sabah8:[marketPersoneller[1]], aksam8:[marketPersoneller[2]], izinli:null }
        ];
    `, context);
    assert.match(vm.runInContext('marketGunDogrula(1, marketVardiyalarGuncel[1])', context), /dinlenme/);
});

test('gece personelinin izin dönüşü seçimi profilde saklanır ve yüklenir', async () => {
    const { context } = uygulama();
    const values = new Map();
    context.localStorage = {
        getItem: key => values.get(key) || null,
        setItem: (key, value) => values.set(key, value)
    };
    vm.runInContext(`
        marketPersoneller[0].yetkinlik = 'sadece_gece';
        marketKadroDegisinceYenile = async () => {};
    `, context);
    await vm.runInContext("marketIzinDonusuGunduzGuncelle(0, 'evet')", context);
    vm.runInContext('marketPersoneller = []', context);
    await vm.runInContext('veriYukle()', context);
    assert.equal(vm.runInContext('marketPersoneller[0].izinDonusuGunduz', context), true);
    assert.equal(vm.runInContext('marketPersoneller[1].izinDonusuGunduz', context), undefined);
});

test('iptal düzenlemeye başlamadan önce görülen çizelgeyi geri getirir', async () => {
    const { context } = uygulama();
    vm.runInContext("marketDuzenlemeModunuAc(); marketIzinliDegistir(0, 'A')", context);
    await vm.runInContext('marketDegisiklikleriIptal()', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'normal');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].izinli', context), null);
});

test('kaydedilmiş manuel çizelge, atanmamış geçici personel yüzünden değiştirilmez', async () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketIzinliDegistir(0, 'A');
        const kayit = marketKayitVerisi();
        marketPersoneller.push({isim:'G', cinsiyet:'E', yetkinlik:'ikisi_de', gecici:true, baslangic:'2026-11-18', bitis:'2026-11-18'});
        marketParametreleri = () => ({hafta:1, baslangic:tarih});
        takvimOku = async () => kayit;
        marketVardiyaOlustur = () => { throw new Error('Kayıtlı takvim yeniden oluşturulmamalı'); };
    `, context);
    await vm.runInContext('marketTakvimOlustur()', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].izinli.isim', context), 'A');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'izin_gunu');
});

test('kadrodan silinmiş personel içeren kayıtlı çizelge korunur ve uyarı gösterilir', async () => {
    const { context, elemanlar } = uygulama();
    vm.runInContext(`
        const kayit = marketKayitVerisi();
        marketPersoneller = marketPersoneller.filter(p => p.isim !== 'A');
        marketParametreleri = () => ({hafta:1, baslangic:tarih});
        takvimOku = async () => kayit;
        marketVardiyaOlustur = () => { throw new Error('Çizelge yeniden oluşturulmamalı'); };
    `, context);
    await vm.runInContext('marketTakvimOlustur()', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', context), 'A');
    assert.match(elemanlar.get('marketKontrolMesaji').innerHTML, /listeden silinen personel/);
});

test('market çizelgesi giriş alanları değiştirilse bile görüntülenen dönemine kaydedilir', async () => {
    const { context } = uygulama();
    const values = new Map();
    context.localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
    vm.runInContext(`
        marketSonBaslangic = tarih; marketSonHafta = 1;
        $('marketBaslangicTarihi').value = '2027-01-01';
        $('marketHaftaSayisi').value = '4';
    `, context);
    await vm.runInContext('marketTakvimiKaydet()', context);
    assert.ok(values.has('guzelel_market_takvim_2026-11-18_1'));
    assert.equal(JSON.parse(values.get('guzelel_market_son_kayit')).adet, 1);
});

test('marketin yeni dönemi kaydedilince eski dönem seçilerek tekrar açılabilir', async () => {
    const { context } = uygulama();
    const values = new Map();
    context.localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
    vm.runInContext(`
        localStorage.setItem('guzelel_market_takvim_2026-11-18_1', JSON.stringify(marketKayitVerisi()));
        marketSonBaslangic = tarih; marketSonHafta = 1;
        $('marketBaslangicTarihi').value = '2026-11-25';
        $('marketHaftaSayisi').value = '1';
        marketVardiyaOlustur = (_hafta, baslangic) => ({
            vardiyalar:[{tarih:baslangic, tip:'normal', gece8:[marketPersoneller[2]],
                sabah8:[marketPersoneller[1]], aksam8:[marketPersoneller[0]], izinli:null}]
        });
    `, context);
    await vm.runInContext('donemSec(true, true)', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', context), 'C');
    await vm.runInContext('marketDegisiklikleriKaydet()', context);
    vm.runInContext("$('marketBaslangicTarihi').value = '2026-11-18'", context);
    await vm.runInContext('donemSec(true, false)', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', context), 'A');
});

test('market dönemi oluşturulamazsa düzenleme ve kaydedilmemiş değişiklik korunur', async () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketDuzenlemeModunuAc();
        marketVardiyalarGuncel[0].gece8[0] = marketPersoneller[2];
        marketVardiyaOlustur = () => ({hata:'Personel eksik'});
    `, context);
    await vm.runInContext('donemSec(true, true)', context);
    assert.equal(vm.runInContext('marketDuzenlemeModu', context), true);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', context), 'C');
});

test('market-only generation does not show two-person leave shifts', async () => {
    const { context, elemanlar } = uygulama();
    vm.runInContext(`
        marketParametreleri = () => ({hafta:1, baslangic:new Date(2026, 10, 16)});
        takvimOku = async () => null;
        marketSonucOnce = marketVardiyalarGuncel;
    `, context);
    await vm.runInContext('marketTakvimOlustur()', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel.length', context), 1);
    assert.equal(elemanlar.get('marketTabloWrapper').style.display, 'none');
    assert.match(elemanlar.get('marketKontrolMesaji').innerHTML, /3 kişiyle tamamlanamadı/);
});

test('new permanent market staff default to automatic leave and can choose a fixed day', async () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketPersoneller = marketPersoneller.slice(0, 2);
        veriKaydet = async () => {};
        marketKadroDegisinceYenile = async () => {};
        $('marketYeniIsim').value = 'D';
        $('marketYeniCinsiyet').value = 'E';
        $('marketYeniDurum').value = 'pasif';
        $('marketYeniYetkinlik').value = 'ikisi_de';
        $('marketKadro').value = 'kalici';
        $('marketYeniIzinGunu').value = 'otomatik';
    `, context);
    await vm.runInContext('marketPersonelEkle()', context);
    assert.equal(vm.runInContext('marketPersoneller[2].aktif', context), false);
    assert.equal(vm.runInContext('marketPersoneller[2].izinTercihi', context), null);
    assert.equal(vm.runInContext('marketPersoneller[2].izinGunu', context), undefined);
    await vm.runInContext("marketIzinTercihiGuncelle(2, '5')", context);
    assert.equal(vm.runInContext('marketPersoneller[2].izinTercihi', context), 5);
});

test('market staff can be marked passive and the choice persists on the staff record', async () => {
    const { context, elemanlar } = uygulama();
    vm.runInContext(`
        veriKaydet = async () => {};
        marketKadroDegisinceYenile = async () => {};
        marketPersonelListesiniGoster();
    `, context);
    assert.match(elemanlar.get('marketPersonelListesi').innerHTML, /Aktif/);
    await vm.runInContext("window.marketPersonelAktiflikGuncelle(0, 'pasif')", context);
    assert.equal(vm.runInContext('marketPersoneller[0].aktif', context), false);
    assert.match(elemanlar.get('marketPersonelListesi').innerHTML, /Pasif/);
});

test('automatic leave assignment prefers a supported day and avoids manually fixed days', () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketPersoneller = [
            {isim:'A', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:null},
            {isim:'B', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:null},
            {isim:'C', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:4},
            {isim:'G', cinsiyet:'E', yetkinlik:'ikisi_de', gecici:true, baslangic:'2026-11-16', bitis:'2026-11-16'}
        ];
        personeller = [{isim:'D', cinsiyet:'E', yetkinlik:'hepsi', marketGorevli:true, marketYetkinlik:'ikisi_de'}];
        izinler = [];
    `, context);
    const secim = vm.runInContext('marketIzinGunleriniSec(marketKalici(), 1, new Date(2026, 10, 16))', context);
    assert.equal(secim.hata, undefined);
    assert.equal(secim.izinGunleri.C, 4);
    assert.equal(Object.values(secim.izinGunleri).length, 3);
    assert.equal(new Set(Object.values(secim.izinGunleri)).size, 3);
    assert.ok(Object.values(secim.izinGunleri).includes(1), 'Monday has temporary cover and should be selected');
});

test('market leave assignment allows at most two manually fixed leaves on one weekday', () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketPersoneller[0].izinTercihi = 2;
        marketPersoneller[1].izinTercihi = 2;
        secim = marketIzinGunleriniSec(marketKalici(), 1, new Date(2026, 10, 16));
    `, context);
    assert.equal(vm.runInContext('secim.hata', context), undefined);
    assert.equal(vm.runInContext('Object.values(secim.izinGunleri).filter(gun => gun === 2).length', context), 2);
    vm.runInContext("marketPersoneller[2].izinTercihi = 2; secim = marketIzinGunleriniSec(marketKalici(), 1, new Date(2026, 10, 16))", context);
    assert.match(vm.runInContext('secim.hata', context), /en fazla iki kalıcı personel/);
});

test('izinli değiştirilirken mevcut ödünç personel korunur', () => {
    const { context } = uygulama();
    vm.runInContext(`
        personeller = [{isim:'D', cinsiyet:'E', yetkinlik:'hepsi', marketGorevli:true, marketYetkinlik:'ikisi_de'}];
        vardiyalarGuncel = [-1,0,1].map(n => ({tarih:gunEkle(tarih,n), gece:[], sabah:[], aksam:[], yedek:['D']}));
        marketIzinliDegistir(0, 'A');
        marketIzinliDegistir(0, 'B');
    `, context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].izinli.isim', context), 'B');
    assert.equal(vm.runInContext("Object.values(marketAlanlari(marketVardiyalarGuncel[0])).flat().filter(p => p.odunc).length", context), 1);
});

test('kadro eklenince düzenlenmiş çizelge yeniden oluşturulmaz', async () => {
    const { context } = uygulama();
    vm.runInContext("marketIzinliDegistir(0, 'A')", context);
    for (const [id, value] of Object.entries({
        marketYeniIsim: 'G', marketYeniCinsiyet: 'E', marketYeniYetkinlik: 'ikisi_de',
        marketKadro: 'gecici', marketGeciciBas: '2026-11-18', marketGeciciBit: '2026-11-18'
    })) {
        vm.runInContext(`$( ${JSON.stringify(id)} )`, context).value = value;
    }
    vm.runInContext("veriKaydet = async () => {}; marketTakvimOlustur = () => { throw new Error('Çizelge yeniden oluşturulmamalı'); }", context);
    await vm.runInContext('marketPersonelEkle()', context);
    assert.equal(vm.runInContext('marketPersoneller.length', context), 4);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].izinli.isim', context), 'A');
});
