const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function uygulama() {
    const elemanlar = new Map();
    const saved = new Map();
    const localStorage = {
        getItem: key => saved.get(key) || null,
        setItem: (key, value) => saved.set(key, value),
        removeItem: key => saved.delete(key),
        key: index => [...saved.keys()][index] || null,
        get length() { return saved.size; }
    };
    const context = vm.createContext({
        document: {
            getElementById(id) {
                if (!elemanlar.has(id)) elemanlar.set(id, { innerHTML: '', style: {} });
                return elemanlar.get(id);
            },
            querySelectorAll: () => []
        },
        localStorage,
        window: { addEventListener() {} },
        console,
        alert() {}
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), context);
    context.saved = saved;
    context.elements = elemanlar;
    return context;
}

function personelSayisi(context, erkek, kadin) {
    const liste = [
        ...Array.from({ length: erkek }, (_, i) => ({ isim: `E${i}`, cinsiyet: 'E', yetkinlik: 'hepsi' })),
        ...Array.from({ length: kadin }, (_, i) => ({ isim: `K${i}`, cinsiyet: 'K', yetkinlik: 'hepsi' }))
    ];
    vm.runInContext(`personeller = ${JSON.stringify(liste)}`, context);
    return liste;
}

test('12 uygun personelde iki izin dışındaki herkes vardiyaya yerleştirilir', () => {
    const context = uygulama();
    personelSayisi(context, 8, 4);
    const { vardiyalar, hata } = vm.runInContext(
        'vardiyaUret(1, new Date(2026, 10, 19), false, 0)', context
    );
    assert.equal(hata, undefined);
    assert.equal(vardiyalar[0].araSabah.length + vardiyalar[0].araAksam.length, 2);
    for (const isim of [...vardiyalar[0].araSabah, ...vardiyalar[0].araAksam]) {
        assert.equal(vm.runInContext(`personelBul(${JSON.stringify(isim)}).cinsiyet`, context), 'K');
    }
    assert.ok(vardiyalar[0].haftalikIzinli);
    assert.equal(vardiyalar[0].haftalikIzinliler.length, 2);
    assert.equal(vardiyalar[0].yedek.length, 0);
    assert.equal(vm.runInContext('gunlukBenzinCalisanlari', context)(vardiyalar[0]).length, 10);
});

test('8 veya 9 uygun personelde ana vardiya kapsamını ara vardiya uğruna azaltmaz', () => {
    for (const [erkek, kadin] of [[5, 3], [6, 3]]) {
        const context = uygulama();
        personelSayisi(context, erkek, kadin);
        const sonuc = vm.runInContext(
            'vardiyaUret(1, new Date(2026, 10, 19), false, 0)', context
        );
        assert.equal(sonuc.hata, undefined);
        assert.equal(sonuc.vardiyalar[0].araSabah.length + sonuc.vardiyalar[0].araAksam.length, 0);
    }
});

test('13 uygun personelde izin dışındaki herkes ek sabah veya akşam kadrosuna yerleştirilir', () => {
    const context = uygulama();
    personelSayisi(context, 8, 5);
    const { vardiyalar, hata } = vm.runInContext(
        'vardiyaUret(1, new Date(2026, 10, 19), false, 0)', context
    );
    assert.equal(hata, undefined);
    assert.equal(vardiyalar[0].araSabah.length, 1);
    assert.equal(vardiyalar[0].araAksam.length, 1);
    assert.equal(vardiyalar[0].haftalikIzinliler.length, 2);
    assert.equal(vardiyalar[0].yedek.length, 0);
    assert.equal(vardiyalar[0].sabah.length + vardiyalar[0].aksam.length, 7);
    assert.equal(new Set([
        ...vardiyalar[0].gece, ...vardiyalar[0].sabah, ...vardiyalar[0].aksam,
        ...vardiyalar[0].araSabah, ...vardiyalar[0].araAksam,
        ...vardiyalar[0].haftalikIzinliler, ...vardiyalar[0].yedek
    ]).size, 13);
    for (const isim of [...vardiyalar[0].araSabah, ...vardiyalar[0].araAksam]) {
        assert.equal(vm.runInContext(`personelBul(${JSON.stringify(isim)}).cinsiyet`, context), 'K');
    }
});

test('akşam vardiyasına en fazla bir kadın atanır', () => {
    const context = uygulama();
    personelSayisi(context, 8, 4);
    const sonuc = vm.runInContext('vardiyaOlusturYeni(7, new Date(2026, 10, 16), false, 10)', context);
    assert.equal(sonuc.hata, undefined);
    for (const gun of sonuc.vardiyalar) {
        assert.ok(gun.aksam.filter(isim =>
            vm.runInContext(`personelBul(${JSON.stringify(isim)}).cinsiyet === 'K'`, context)).length <= 1);
    }
});

test('pasif personel gece-gündüzü aktiflerle paylaşır, aktif personel akşam vardiyasına öncelik alır', () => {
    const context = uygulama();
    personelSayisi(context, 12, 0);
    vm.runInContext(`
        personeller.forEach((p, i) => { p.aktif = i < 8; });
    `, context);
    const sonuc = vm.runInContext('vardiyaUret(7, new Date(2026, 10, 16), false, 0)', context);
    assert.equal(sonuc.hata, undefined);
    const vardiyaDurumSayisi = tip => sonuc.vardiyalar.flatMap(gun => gun[tip])
        .reduce((sayilar, isim) => {
            const aktif = vm.runInContext(`personelAktifMi(personelBul(${JSON.stringify(isim)}))`, context);
            sayilar[aktif ? 'aktif' : 'pasif']++;
            return sayilar;
        }, { aktif: 0, pasif: 0 });
    const gece = vardiyaDurumSayisi('gece');
    const aksam = vardiyaDurumSayisi('aksam');
    assert.ok(Math.abs(gece.aktif - gece.pasif) <= 2);
    assert.ok(aksam.aktif > aksam.pasif);
    assert.ok(sonuc.vardiyalar.filter(gun => gun.sabah.some(isim =>
        vm.runInContext(`personelAktifMi(personelBul(${JSON.stringify(isim)}))`, context))
        && gun.sabah.some(isim => !vm.runInContext(`personelAktifMi(personelBul(${JSON.stringify(isim)}))`, context))).length >= 5);
});

test('haftada herkes bir kez izin alır; yeterli kapasitede ikinci izin başka personele verilir', () => {
    const context = uygulama();
    const personeller = personelSayisi(context, 6, 4);
    const { vardiyalar, hata } = vm.runInContext(
        'vardiyaOlusturYeni(14, new Date(2026, 10, 16), false, 1)', context
    );
    assert.equal(hata, undefined);
    for (let hafta = 0; hafta < 2; hafta++) {
        const izinSayilari = Object.fromEntries(personeller.map(p => [p.isim, 0]));
        for (const gun of vardiyalar.slice(hafta * 7, (hafta + 1) * 7)) {
            assert.ok(gun.haftalikIzinliler.length >= 1 && gun.haftalikIzinliler.length <= 2);
            assert.equal(gun.yedek.length, 0);
            assert.equal(vm.runInContext('gunlukBenzinCalisanlari', context)(gun).length
                + gun.haftalikIzinliler.length, personeller.length);
            for (const isim of gun.haftalikIzinliler) izinSayilari[isim]++;
            if (gun.haftalikIzinliler.length === 2) {
                const [ilk, ikinci] = gun.haftalikIzinliler.map(isim =>
                    vm.runInContext(`personelBul(${JSON.stringify(isim)}).cinsiyet`, context));
                assert.ok(!(ilk === 'K' && ikinci === 'K'));
            }
        }
        assert.ok(Object.values(izinSayilari).every(sayi => sayi === 1));
    }
});

test('haftalık izinler yıllık izinden ayrı planlanır ve market görevleriyle çakışmaz', () => {
    const context = uygulama();
    const personeller = personelSayisi(context, 7, 4);
    vm.runInContext(`
        izinler = [{ personel:'E0', baslangic:'2026-11-16', bitis:'2026-11-18' }];
        marketVardiyalarGuncel = [{
            tarih:new Date(2026, 10, 19), tip:'normal',
            gece8:[{isim:'M0'}], sabah8:[{isim:'M1'}], aksam8:[{isim:'E1', odunc:true}]
        }];
    `, context);
    const sonuc = vm.runInContext('vardiyaOlusturYeni(7, new Date(2026, 10, 16), false, 40)', context);
    assert.equal(sonuc.hata, undefined);
    for (const p of personeller) {
        const izinGunleri = sonuc.vardiyalar.filter(v => v.haftalikIzinliler.includes(p.isim));
        assert.equal(izinGunleri.length, 1, p.isim);
        assert.equal(vm.runInContext('izinKontrol', context)(p.isim, izinGunleri[0].tarih), false);
        assert.equal(vm.runInContext('marketCalismaHaritasi', context)(izinGunleri[0].tarih)[p.isim], undefined);
    }
    for (const gun of sonuc.vardiyalar) {
        const calisanlar = vm.runInContext('gunlukBenzinCalisanlari', context)(gun);
        const market = vm.runInContext('marketCalismaHaritasi', context)(gun.tarih);
        for (const p of personeller) {
            const yillik = vm.runInContext('izinKontrol', context)(p.isim, gun.tarih);
            assert.equal(calisanlar.includes(p.isim), !yillik && !market[p.isim] && !gun.haftalikIzinliler.includes(p.isim));
        }
    }
});

test('tüm hafta yıllık izinli personel çalıştırılmaz, diğerlerinin haftalık izni korunur', () => {
    const context = uygulama();
    personelSayisi(context, 7, 4);
    vm.runInContext("izinler = [{personel:'E0', baslangic:'2026-11-16', bitis:'2026-11-22'}]", context);
    const sonuc = vm.runInContext('vardiyaOlusturYeni(7, new Date(2026, 10, 16), false, 40)', context);
    assert.equal(sonuc.hata, undefined);
    assert.ok(sonuc.vardiyalar.every(g => !g.haftalikIzinliler.includes('E0')
        && !vm.runInContext('gunlukBenzinCalisanlari', context)(g).includes('E0')));
    for (const isim of vm.runInContext("personeller.slice(1).map(p => p.isim)", context)) {
        assert.equal(sonuc.vardiyalar.filter(g => g.haftalikIzinliler.includes(isim)).length, 1);
    }
});

test('uygun gece personeli yoksa personeli yedek gösterip başarılı plan üretmez', () => {
    const context = uygulama();
    personelSayisi(context, 4, 5);
    vm.runInContext("personeller.slice(0, 4).forEach(p => { p.yetkinlik = 'sadece_sabah'; })", context);
    const sonuc = vm.runInContext('vardiyaOlusturYeni(7, new Date(2026, 10, 16), false, 4)', context);
    assert.match(sonuc.hata, /tamamı.*yerleştirilemedi/);
    assert.equal(sonuc.vardiyalar, undefined);
});

test('elle düzenlemede sabah ve akşama ek kişi eklenebilir ama gece sınırı korunur', () => {
    const context = uygulama();
    personelSayisi(context, 8, 0);
    vm.runInContext(`
        vardiyalarGuncel = [{
            tarih:new Date(2026, 10, 19), gece:[], sabah:[], aksam:[], araSabah:[], araAksam:[],
            haftalikIzinli:'E7', haftalikIzinliler:['E7'], izinli:['E7']
        }];
    `, context);
    assert.equal(vm.runInContext("vardiyaListesiDogrula(0, 'sabah', ['E0','E1','E2','E3'])", context), null);
    assert.equal(vm.runInContext("vardiyaListesiDogrula(0, 'aksam', ['E0','E1','E2','E3'])", context), null);
    assert.match(vm.runInContext("vardiyaListesiDogrula(0, 'gece', ['E0','E1','E2'])", context), /en fazla 2/);
});

test('elle düzenlemede akşam vardiyasına ikinci kadın eklenemez', () => {
    const context = uygulama();
    personelSayisi(context, 3, 3);
    vm.runInContext(`
        vardiyalarGuncel = [{
            tarih:new Date(2026, 10, 19), gece:[], araSabah:[], sabah:[], araAksam:[],
            aksam:['E0','K0'], haftalikIzinli:'E2', haftalikIzinliler:['E2'], izinli:['E2']
        }];
    `, context);
    assert.equal(
        vm.runInContext("vardiyaListesiDogrula(0, 'aksam', ['E0','K0','K1'])", context),
        '16:00-00:00 akşam vardiyasında en fazla bir kadın çalışabilir.'
    );
});

test('yedek yokken iki personelin haftalık izinleri güvenli biçimde karşılıklı değiştirilebilir', () => {
    const context = uygulama();
    personelSayisi(context, 7, 0);
    vm.runInContext(`
        sonBaslangic = new Date(2026, 10, 16);
        vardiyalarGuncel = Array.from({length:7}, (_, i) => ({
            tarih:gunEkle(sonBaslangic, i), gece:[], araSabah:[],
            sabah:personeller.filter(p => p.isim !== 'E' + i).map(p => p.isim),
            araAksam:[], aksam:[], haftalikIzinli:'E' + i,
            haftalikIzinliler:['E' + i], ekIzinliler:[], izinli:['E' + i]
        }));
        menuAc = (_anchor, secenekler) => { sonMenu = secenekler; };
        benzIzinliEkle(0, {});
        sonMenu.find(x => x.metin.includes('E1')).islem();
    `, context);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].haftalikIzinli', context), 'E1');
    assert.equal(vm.runInContext('vardiyalarGuncel[1].haftalikIzinli', context), 'E0');
    assert.ok(vm.runInContext("vardiyalarGuncel[0].sabah.includes('E0') && vardiyalarGuncel[1].sabah.includes('E1')", context));
    assert.ok(vm.runInContext("vardiyalarGuncel.every(v => gunlukDinlenmeDurumu(v).yedek.length === 0)", context));
});

test('izin takası ertesi günün gece vardiyasıyla çakışırsa iki gün de değiştirilmez', () => {
    const context = uygulama();
    personelSayisi(context, 7, 0);
    vm.runInContext(`
        sonBaslangic = new Date(2026, 10, 16);
        vardiyalarGuncel = Array.from({length:7}, (_, i) => ({
            tarih:gunEkle(sonBaslangic, i), gece:[], araSabah:[],
            sabah:personeller.filter(p => p.isim !== 'E' + i).map(p => p.isim),
            araAksam:[], aksam:[], haftalikIzinli:'E' + i,
            haftalikIzinliler:['E' + i], ekIzinliler:[], izinli:['E' + i]
        }));
        vardiyalarGuncel[2].sabah = vardiyalarGuncel[2].sabah.filter(n => n !== 'E0');
        marketVardiyalarGuncel = [{
            tarih:gunEkle(sonBaslangic, 2), tip:'normal', gece8:[{isim:'E0', odunc:true}],
            sabah8:[{isim:'M0'}], aksam8:[{isim:'M1'}]
        }];
    `, context);
    assert.match(vm.runInContext("haftalikIzinTakasi(0, 'E1')", context), /00:00/);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].haftalikIzinli', context), 'E0');
    assert.equal(vm.runInContext('vardiyalarGuncel[1].haftalikIzinli', context), 'E1');
});

test('haftalık takvimde günlük dinlenme ve ara vardiya kuralları korunur', () => {
    const context = uygulama();
    personelSayisi(context, 6, 4);
    const sonuc = vm.runInContext(
        'vardiyaOlusturYeni(7, new Date(2026, 10, 19), false, 6)', context
    );
    assert.equal(sonuc.hata, undefined);
    assert.equal(sonuc.vardiyalar.length, 7);
    for (const gun of sonuc.vardiyalar) {
        assert.ok(gun.haftalikIzinli);
        assert.ok(gun.haftalikIzinliler.length >= 1 && gun.haftalikIzinliler.length <= 2);
        assert.equal(gun.yedek.length, 0);
        for (const isim of [...gun.araSabah, ...gun.araAksam]) {
            assert.equal(vm.runInContext(`personelBul(${JSON.stringify(isim)}).cinsiyet`, context), 'K');
        }
    }
});

test('izin dönüşü benzinlikte 00:00 vardiyasını engeller ama 07:00 vardiyasına izin verir', () => {
    const context = uygulama();
    personelSayisi(context, 6, 4);
    vm.runInContext(`
        const oncekiTarih = new Date(2026, 10, 18);
        const donusTarihi = new Date(2026, 10, 19);
        izinler = [{ personel: 'E0', baslangic: '2026-11-18', bitis: '2026-11-18' }];
        vardiyalarGuncel = [
            { tarih: oncekiTarih, gece: [], araSabah: [], sabah: [], araAksam: [], aksam: [],
                haftalikIzinli: 'E1', haftalikIzinliler: ['E1'], ekIzinliler: [], izinli: ['E1'] },
            { tarih: donusTarihi, gece: [], araSabah: [], sabah: [], araAksam: [], aksam: [],
                haftalikIzinli: 'E2', haftalikIzinliler: ['E2'], ekIzinliler: [], izinli: ['E2'] }
        ];
    `, context);

    assert.match(
        vm.runInContext("vardiyaListesiDogrula(1, 'gece', ['E0'])", context),
        /izin dönüşü 00:00-08:00/
    );
    assert.equal(vm.runInContext("vardiyaListesiDogrula(1, 'araSabah', ['K0'])", context), null);

    vm.runInContext(`
        izinler = [];
        vardiyalarGuncel[0].haftalikIzinli = 'E0';
        vardiyalarGuncel[0].haftalikIzinliler = ['E0'];
        vardiyalarGuncel[0].izinli = ['E0'];
    `, context);
    assert.match(
        vm.runInContext("vardiyaListesiDogrula(1, 'gece', ['E0'])", context),
        /izin dönüşü 00:00-08:00/
    );
});

test('08:00-16:00 vardiyası 00:00-08:00 geçişine uygundur, 16:00-00:00 sonrası sabah ve ara sabah yasaktır', () => {
    const context = uygulama();
    assert.equal(vm.runInContext("benzinVardiyaGecisiUygun('sabah', 'gece')", context), true);
    assert.equal(vm.runInContext("benzinVardiyaGecisiUygun('aksam', 'sabah')", context), false);
    assert.equal(vm.runInContext("benzinVardiyaGecisiUygun('aksam', 'araSabah')", context), false);
    assert.equal(vm.runInContext("dinlenmeYeterli('sabah', 'gece')", context), true);

    personelSayisi(context, 6, 4);
    vm.runInContext(`
        vardiyalarGuncel = [
            {tarih:new Date(2026, 10, 18), gece:[], araSabah:[], sabah:[], araAksam:[], aksam:['K0'],
                haftalikIzinliler:['E1'], izinli:['E1']},
            {tarih:new Date(2026, 10, 19), gece:[], araSabah:[], sabah:[], araAksam:[], aksam:[],
                haftalikIzinliler:['E1'], izinli:['E1']}
        ];
    `, context);
    assert.match(vm.runInContext("vardiyaListesiDogrula(1, 'sabah', ['K0'])", context), /dünkü 16:00-00:00/);
    assert.match(vm.runInContext("vardiyaListesiDogrula(1, 'araSabah', ['K0'])", context), /dünkü 16:00-00:00/);
});

test('08:00-16:00 çalışanı uygunsa ertesi günün 00:00-08:00 vardiyasına öncelik verilir', () => {
    const context = uygulama();
    personelSayisi(context, 6, 4);
    vm.runInContext(`
        vardiyalarGuncel = [{
            tarih:new Date(2026, 10, 18), gece:[], araSabah:[], sabah:['E0'], araAksam:[],
            aksam:['E1','E2'], haftalikIzinliler:[], izinli:[]
        }];
    `, context);
    const sonuc = vm.runInContext('vardiyaUret(1, new Date(2026, 10, 19), false, 1)', context);
    assert.equal(sonuc.hata, undefined);
    const ertesiGece = sonuc.vardiyalar[0].gece;
    if (!sonuc.vardiyalar[0].haftalikIzinliler.includes('E0')) {
        assert.ok(ertesiGece.includes('E0'));
    }
});

test('8 erkek ve 4 kadınla herkes haftalık izin alır ve iki kadın aynı güne gelmez', () => {
    const context = uygulama();
    personelSayisi(context, 8, 4);
    const sonuc = vm.runInContext('vardiyaOlusturYeni(7, new Date(2026, 10, 16), false, 10)', context);
    assert.equal(sonuc.hata, undefined);
    assert.equal(sonuc.vardiyalar.length, 7);
    assert.ok(sonuc.vardiyalar.every(gun => gun.haftalikIzinliler.length === 1
        || gun.haftalikIzinliler.length === 2));
    for (const personel of vm.runInContext('personeller', context)) {
        assert.equal(sonuc.vardiyalar.filter(gun => gun.haftalikIzinliler.includes(personel.isim)).length, 1);
    }
    for (const gun of sonuc.vardiyalar) {
        if (gun.haftalikIzinliler.length !== 2) continue;
        const cinsiyetler = gun.haftalikIzinliler.map(isim =>
            vm.runInContext(`personelBul(${JSON.stringify(isim)}).cinsiyet`, context));
        assert.ok(!(cinsiyetler[0] === 'K' && cinsiyetler[1] === 'K'));
    }
    assert.ok(sonuc.vardiyalar.some(gun => gun.haftalikIzinliler.length === 2
        && gun.haftalikIzinliler.every(isim =>
            vm.runInContext(`personelBul(${JSON.stringify(isim)}).cinsiyet === 'E'`, context))));
});

test('haftada erkek sayısı yetersizse iki kadın aynı gün izne düşeceği için uyarı verir', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    personelSayisi(context, 2, 10);
    vm.runInContext(`
        marketPersoneller = ['M0','M1','M2'].map(isim =>
            ({isim, cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:null}));
        marketVardiyaOlustur = (_hafta, baslangic) => ({
            izinGunleri:{},
            oncekiDonemVardiyasi:{},
            vardiyalar:Array.from({length:7}, (_, i) => ({
                tarih:gunEkle(baslangic, i), tip:'normal',
                gece8:[marketPersoneller[0]], sabah8:[marketPersoneller[1]],
                aksam8:[marketPersoneller[2]], izinli:null
            }))
        });
        $('baslangicTarihi').value = '2026-11-16';
        $('gunSayisi').value = '7';
        $('hafizaKullan').value = 'hayir';
        $('marketBaslangicTarihi').value = '2026-11-16';
        $('marketHaftaSayisi').value = '1';
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.match(alerts.at(-1), /aynı gün iki kadın izinli olmadan/);
    assert.equal(vm.runInContext('vardiyalarGuncel.length', context), 0);
});

test('elle güncelleme iki kadın izinli yerine erkek personeli seçer', () => {
    const context = uygulama();
    personelSayisi(context, 2, 2);
    vm.runInContext(`
        vardiyalarGuncel = [{
            tarih:new Date(2026, 10, 19), gece:[], araSabah:[], sabah:[], araAksam:[], aksam:[],
            haftalikIzinli:'K0', haftalikIzinliler:['K0','K1'], ekIzinliler:[], izinli:['K0','K1']
        }];
        const basarili = haftalikIzinGuncelle(vardiyalarGuncel[0]);
    `, context);
    assert.equal(vm.runInContext('basarili', context), true);
    const names = vm.runInContext('vardiyalarGuncel[0].haftalikIzinliler', context);
    assert.equal(names.length, 2);
    const cinsiyetler = names.map(name =>
        vm.runInContext(`personelBul(${JSON.stringify(name)}).cinsiyet`, context));
    assert.ok(!(cinsiyetler[0] === 'K' && cinsiyetler[1] === 'K'));
    assert.ok(cinsiyetler.includes('E'));
});

test('yıllık izin haftalık izinden ayrı kalır ve elle ara vardiyaya yalnız uygun kadın eklenir', () => {
    const context = uygulama();
    personelSayisi(context, 6, 4);
    vm.runInContext(`
        const tarih = new Date(2026, 10, 19);
        izinler = [{ personel: 'E0', baslangic: '2026-11-19', bitis: '2026-11-19' }];
        vardiyalarGuncel = [{
            tarih, gece: ['E1', 'E2'], araSabah: [], sabah: [], araAksam: [],
            aksam: [], haftalikIzinli: 'E3', izinli: ['E3'], yedek: [], haftasonu: false
        }];
        duzenlemeModu = true;
    `, context);

    const sonuc = vm.runInContext('vardiyaUret(1, new Date(2026, 10, 19), false, 0)', context);
    assert.notEqual(sonuc.vardiyalar[0].haftalikIzinli, 'E0');
    assert.equal(vm.runInContext(
        "vardiyaListesiDogrula(0, 'araSabah', ['K0'])", context
    ), null);
    vm.runInContext("vardiyaListesiUygula(0, 'araSabah', ['K0'])", context);
    assert.equal(vm.runInContext('JSON.stringify(vardiyalarGuncel[0].araSabah)', context), '["K0"]');
    assert.equal(vm.runInContext('vardiyalarGuncel[0].haftalikIzinli', context), 'E3');
    assert.match(vm.runInContext(
        "vardiyaListesiDogrula(0, 'araAksam', ['E4'])", context
    ) || '', /çalışamaz/);
});

test('düzenleme modunda sınırsız sayıda ek izinli seçilebilir ve kaldırılabilir', () => {
    const context = uygulama();
    personelSayisi(context, 4, 2);
    vm.runInContext(`
        const tarih = new Date(2026, 10, 19);
        vardiyalarGuncel = [{
            tarih, gece: ['E0'], araSabah: [], sabah: [], araAksam: [], aksam: [],
            haftalikIzinli: 'E1', ekIzinliler: [], izinli: ['E1'], yedek: [],
            haftasonu: false
        }];
        duzenlemeModu = true;
        menuAc = (anchor, secenekler) => { sonMenu = secenekler; };
    `, context);

    for (const isim of ['K0', 'K1', 'E2']) {
        vm.runInContext('ekIzinliEkle(0, {})', context);
        assert.ok(vm.runInContext(`sonMenu.some(x => x.metin.includes('${isim}'))`, context));
        vm.runInContext(`sonMenu.find(x => x.metin.includes('${isim}')).islem()`, context);
    }

    assert.equal(vm.runInContext('JSON.stringify(vardiyalarGuncel[0].ekIzinliler)', context), '["K0","K1","E2"]');
    assert.equal(vm.runInContext('vardiyalarGuncel[0].haftalikIzinli', context), 'E1');
    assert.equal(vm.runInContext('vardiyalarGuncel[0].yedek.join(",")', context), 'E3');
    assert.match(context.elements.get('tabloAlan').innerHTML, /Ek izinli ekle/);
    assert.match(context.elements.get('tabloAlan').innerHTML, /Ek izinli:.*K0/);
    assert.match(vm.runInContext(
        "vardiyaListesiDogrula(0, 'sabah', ['K0'])", context
    ), /ek izinli/);

    vm.runInContext("ekIzinliCikar(0, 'K1')", context);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].ekIzinliler.join(",")', context), 'K0,E2');
    assert.equal(vm.runInContext('vardiyalarGuncel[0].yedek.join(",")', context), 'E3,K1');
});

test('eski kayıtlı izinliler haftalık ve ek izin olarak ayrıştırılır', () => {
    const context = uygulama();
    personelSayisi(context, 3, 0);
    vm.runInContext(`
        const tarih = new Date(2026, 10, 19);
        vardiyalarGuncel = [{
            tarih, gece: [], araSabah: [], sabah: [], araAksam: [], aksam: [],
            izinli: ['E0', 'E1', 'E2'], yedek: [], haftasonu: false
        }];
    `, context);

    assert.equal(vm.runInContext('haftalikIzinIsmi(vardiyalarGuncel[0])', context), 'E0');
    assert.equal(vm.runInContext('ekIzinliIsimleri(vardiyalarGuncel[0]).join(",")', context), 'E1,E2');
});

test('adalet hesabı market saatlerini, gece/hafta sonu yükünü ve haftalık izni kapsar', () => {
    const context = uygulama();
    personelSayisi(context, 2, 0);
    vm.runInContext(`
        const tarih = new Date(2026, 10, 21);
        marketVardiyalarGuncel = [{
            tarih, tip: 'normal',
            gece8: [{ isim: 'E0' }], sabah8: [{ isim: 'MARKET1' }],
            aksam8: [{ isim: 'MARKET2' }]
        }];
        vardiyalarGuncel = [{
            tarih, gece: [], araSabah: [], sabah: [], araAksam: [], aksam: [],
            haftalikIzinli: 'E1', izinli: ['E1'], yedek: [], haftasonu: true
        }];
    `, context);
    const rapor = vm.runInContext('adaletOzeti(vardiyalarGuncel)', context);
    assert.equal(rapor.toplamFark, 8);
    assert.equal(rapor.geceFark, 8);
    assert.equal(rapor.hsFark, 8);
    assert.equal(rapor.izinFark, 1);
    assert.equal(rapor.skor, 60);
    vm.runInContext('istatistikGoster(vardiyalarGuncel)', context);
    assert.match(context.elements.get('istatistikAlan').innerHTML, /Market: 8 saat/);
    assert.match(context.elements.get('istatistikAlan').innerHTML, /Gece yükü: 8 saat/);
});

test('Excel adalet raporu aynı gün izinli olan iki personeli de sayar', () => {
    const context = uygulama();
    personelSayisi(context, 2, 0);
    vm.runInContext(`
        vardiyalarGuncel = [{
            tarih:new Date(2026, 10, 19), gece:[], sabah:[], aksam:[], araSabah:[], araAksam:[],
            haftalikIzinli:'E0', haftalikIzinliler:['E0','E1'], ekIzinliler:[], izinli:['E0','E1']
        }];
        XLSX = {
            utils: {
                aoa_to_sheet: rows => rows,
                book_new: () => ({}),
                book_append_sheet: (_book, sheet, name) => { if (name === 'Adalet') excelRapor = sheet; }
            },
            writeFile: () => {}
        };
        excelIndir();
    `, context);
    assert.equal(vm.runInContext('excelRapor[1][6]', context), 1);
    assert.equal(vm.runInContext('excelRapor[2][6]', context), 1);
});

test('onaylanan kayıt ara vardiyaları, haftalık izni ve yedekleri saklar', async () => {
    const context = uygulama();
    vm.runInContext(`
        const tarih = new Date(2026, 10, 19);
        personeller = [
            { isim: 'E0', cinsiyet: 'E', yetkinlik: 'hepsi' },
            { isim: 'E1', cinsiyet: 'E', yetkinlik: 'hepsi' },
            { isim: 'K0', cinsiyet: 'K', yetkinlik: 'hepsi' },
            { isim: 'E2', cinsiyet: 'E', yetkinlik: 'hepsi' },
            { isim: 'E3', cinsiyet: 'E', yetkinlik: 'hepsi' },
            { isim: 'E4', cinsiyet: 'E', yetkinlik: 'hepsi' }
        ];
        vardiyalarGuncel = [{
            tarih, gece: ['E0'], araSabah: ['K0'], sabah: [], araAksam: [],
            aksam: ['E1'], haftalikIzinli: 'E2', haftalikIzinliler: ['E2', 'E4'],
            ekIzinliler: ['E3'], yedek: [], izinli: ['E2', 'E4', 'E3'], haftasonu: false
        }];
        sonBaslangic = tarih;
        sonGunSayisi = 1;
    `, context);

    await vm.runInContext('degisiklikleriOnayla()', context);
    const kayit = JSON.parse(context.saved.get('guzelel_takvim_2026-11-19_1'));
    assert.deepEqual(kayit[0].araSabah, ['K0']);
    assert.deepEqual(kayit[0].araAksam, []);
    assert.equal(kayit[0].haftalikIzinli, 'E2');
    assert.deepEqual(kayit[0].haftalikIzinliler, ['E2', 'E4']);
    assert.deepEqual(kayit[0].ekIzinliler, ['E3']);
    assert.deepEqual(kayit[0].izinli, ['E2', 'E4', 'E3']);
    assert.deepEqual(kayit[0].yedek, []);
    assert.equal(JSON.parse(context.saved.get('guzelel_benzinlik_son_kayit')).baslangic, '2026-11-19');
});

test('açılışta iki çizelgenin son onaylı hali ve dönemleri hafıza kapalı olsa da yüklenir', async () => {
    const ilk = uygulama();
    personelSayisi(ilk, 3, 0);
    vm.runInContext(`
        marketPersoneller = ['A','B','C'].map((isim, i) => ({isim, cinsiyet:'E', yetkinlik:'ikisi_de', izinGunu:i+1}));
        const bt = new Date(2026, 9, 1), mt = new Date(2026, 8, 1);
        vardiyalarGuncel = [{tarih:bt, gece:['E0'], sabah:['E1'], aksam:['E2'], araSabah:[], araAksam:[], haftalikIzinli:null, izinli:[]}];
        sonBaslangic = bt; sonGunSayisi = 1;
        marketVardiyalarGuncel = [{tarih:mt, tip:'normal', gece8:[marketPersoneller[2]], sabah8:[marketPersoneller[1]], aksam8:[marketPersoneller[0]], izinli:null}];
        marketSonBaslangic = mt; marketSonHafta = 1;
    `, ilk);
    await vm.runInContext('degisiklikleriOnayla();', ilk);
    await vm.runInContext('marketTakvimiKaydet()', ilk);
    const ikinci = uygulama();
    for (const [k, v] of ilk.saved) ikinci.saved.set(k, v);
    vm.runInContext(`
        $('hafizaKullan').value = 'hayir';
        olaylariBagla = () => {};
        vardiyaOlusturYeni = () => { throw new Error('Benzinlik çizelgesi yeniden oluşturuldu'); };
        marketVardiyaOlustur = () => { throw new Error('Market çizelgesi yeniden oluşturuldu'); };
    `, ikinci);
    await vm.runInContext('baslat()', ikinci);
    assert.equal(ikinci.elements.get('baslangicTarihi').value, '2026-10-01');
    assert.equal(ikinci.elements.get('gunSayisi').value, 1);
    assert.equal(ikinci.elements.get('marketBaslangicTarihi').value, '2026-09-01');
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', ikinci), 'E0');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', ikinci), 'C');
});

test('benzinlik verisi değişince çizelge otomatik yeniden oluşturulmaz', async () => {
    const context = uygulama();
    vm.runInContext(`
        vardiyalarGuncel = [{tarih:new Date(2026, 10, 19), gece:['E0'], sabah:[], aksam:[]}];
        takvimOlustur = () => { throw new Error('Çizelge yeniden oluşturulmamalı'); };
    `, context);
    await vm.runInContext('verisiDegisti()', context);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', context), 'E0');
    assert.match(context.elements.get('kontrolMesaji').innerHTML, /Mevcut çizelge korundu/);
});

test('daha yeni bulut kaydı eski yerel kaydın yerine yüklenir', async () => {
    const context = uygulama();
    context.saved.set('guzelel_benzinlik_son_kayit', JSON.stringify({baslangic:'2026-01-01', adet:1, veri:[{gece:['eski']}], kaydedildi:1}));
    context.remote = {baslangic:'2026-02-01', adet:1, veri:[{gece:['yeni']}], kaydedildi:2};
    vm.runInContext(`
        db = {};
        doc = () => ({});
        getDoc = async () => ({exists: () => true, data: () => ({data: remote})});
    `, context);
    const kayit = await vm.runInContext("sonTakvimOku('guzelel_benzinlik_son_kayit', 'takvimler')", context);
    assert.equal(kayit.veri[0].gece[0], 'yeni');
    assert.equal(JSON.parse(context.saved.get('guzelel_benzinlik_son_kayit')).baslangic, '2026-02-01');
});

test('kaydı bulunamayan son dönem için benzinlik çizelgesi sessizce yeniden üretilmez', async () => {
    const context = uygulama();
    context.saved.set('guzelel_benzinlik_son_kayit', JSON.stringify({baslangic:'2026-10-01', adet:1, kaydedildi:1}));
    vm.runInContext(`
        olaylariBagla = () => {};
        vardiyaOlusturYeni = () => { throw new Error('Eksik kayıt yeniden oluşturulmamalı'); };
    `, context);
    await vm.runInContext('baslat()', context);
    assert.match(context.elements.get('kontrolMesaji').innerHTML, /kayıt silinmedi/i);
});

test('açıkça sıfırlanan kayıt eski yerel kopyadan geri yüklenmez', async () => {
    const context = uygulama();
    const eski = [{tarih:'2026-10-01T00:00:00.000Z', gece:['ESKİ'], sabah:[], aksam:[]}];
    context.saved.set('guzelel_takvim_2026-10-01_1', JSON.stringify(eski));
    context.saved.set('guzelel_benzinlik_son_kayit', JSON.stringify({baslangic:'2026-10-01', adet:1, veri:null, kaydedildi:2}));
    vm.runInContext(`
        olaylariBagla = () => {};
        vardiyaOlusturYeni = () => ({vardiyalar:[{tarih:new Date(2026, 9, 1), gece:['YENİ'], sabah:[], aksam:[]}], uyarilar:[]});
    `, context);
    await vm.runInContext('baslat()', context);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', context), 'YENİ');
});

test('yeni dönem oluşturulduğunda önceki kayıt korunur ve tekrar açılabilir', async () => {
    const context = uygulama();
    const onceki = [{ tarih:'2026-10-01T00:00:00.000Z', gece:['ESKİ'], sabah:[], aksam:[], araSabah:[], araAksam:[], haftalikIzinli:'E0', izinli:['E0'] }];
    context.saved.set('guzelel_takvim_2026-10-01_1', JSON.stringify(onceki));
    vm.runInContext(`
        $('baslangicTarihi').value = '2026-10-08';
        $('gunSayisi').value = '1';
        $('hafizaKullan').value = 'hayir';
        vardiyalarGuncel = [{...JSON.parse(localStorage.getItem('guzelel_takvim_2026-10-01_1'))[0], tarih:new Date(2026, 9, 1)}];
        sonBaslangic = new Date(2026, 9, 1); sonGunSayisi = 1;
        vardiyaOlusturYeni = () => ({vardiyalar:[{tarih:new Date(2026, 9, 8), gece:['YENİ'], sabah:[], aksam:[], izinli:[]}], uyarilar:[]});
    `, context);
    await vm.runInContext('donemSec(false, true)', context);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', context), 'YENİ');
    assert.equal(JSON.parse(context.saved.get('guzelel_takvim_2026-10-01_1'))[0].gece[0], 'ESKİ');
    await vm.runInContext('degisiklikleriOnayla()', context);
    vm.runInContext("$('baslangicTarihi').value = '2026-10-01'", context);
    await vm.runInContext('donemSec(false, false)', context);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', context), 'ESKİ');
});

test('kaydedilmemiş taslak ve aynı dönemdeki kayıt için ayrı uyarılar korunur', async () => {
    const context = uygulama();
    const warnings = [];
    context.confirm = message => { warnings.push(message); return false; };
    vm.runInContext(`
        $('baslangicTarihi').value = '2026-10-01'; $('gunSayisi').value = '1';
        benzinTaslak = true;
    `, context);
    await vm.runInContext('donemSec(false, true)', context);
    assert.match(warnings.pop(), /kaydedilmemiş/);
    context.saved.set('guzelel_takvim_2026-10-01_1', JSON.stringify([{ gece: [], sabah: [], aksam: [] }]));
    vm.runInContext('benzinTaslak = false', context);
    await vm.runInContext('donemSec(false, true)', context);
    assert.match(warnings.pop(), /üzerine yazılır/);
});

test('dönem oluşturma başarısız olursa düzenleme ve kaydedilmemiş değişiklik korunur', async () => {
    const context = uygulama();
    context.confirm = () => true;
    vm.runInContext(`
        vardiyalarGuncel = [{tarih:new Date(2026, 9, 1), gece:['DEĞİŞİKLİK'], sabah:[], aksam:[]}];
        duzenlemeModu = true;
        vardiyaOlusturYeni = () => ({hata:'Personel eksik'});
    `, context);
    await vm.runInContext('donemSec(false, true)', context);
    assert.equal(vm.runInContext('duzenlemeModu', context), true);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', context), 'DEĞİŞİKLİK');
});

test('bulut dönemi kontrol edilemezse yeni çizelge oluşturulmaz', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    vm.runInContext(`
        db = {};
        doc = () => ({});
        getDoc = async () => { throw new Error('bağlantı hatası'); };
        vardiyaOlusturYeni = () => { throw new Error('Çizelge oluşturulmamalı'); };
    `, context);
    await vm.runInContext('donemSec(false, true)', context);
    assert.match(alerts[0], /buluttan kontrol edilemedi/);
});

test('existing petrol staff can be enabled as a Joker and its market skill is saved', async () => {
    const context = uygulama();
    personelSayisi(context, 1, 0);
    vm.runInContext('personelListesiniGoster()', context);
    assert.match(context.elements.get('personelListesi').innerHTML, /çalışma durumu/);
    assert.match(context.elements.get('personelListesi').innerHTML, /Aktif/);
    assert.match(context.elements.get('personelListesi').innerHTML, /Joker: Hayır/);
    assert.match(context.elements.get('personelListesi').innerHTML, /Market: Gece\+Gündüz/);
    await vm.runInContext(`
        window.personelOzellikGuncelle(0, 'aktif', 'pasif');
        window.personelOzellikGuncelle(0, 'joker', 'evet');
        window.personelOzellikGuncelle(0, 'marketYetkinlik', 'sadece_gece');
    `, context);
    assert.equal(vm.runInContext('personeller[0].aktif', context), false);
    assert.equal(vm.runInContext('personeller[0].joker', context), true);
    assert.equal(vm.runInContext('personeller[0].marketGorevli', context), true);
    assert.equal(vm.runInContext('personeller[0].marketYetkinlik', context), 'sadece_gece');
    assert.equal(JSON.parse(context.saved.get('guzelel_personeller'))[0].aktif, false);
    assert.equal(JSON.parse(context.saved.get('guzelel_personeller'))[0].marketGorevli, true);
});

test('joint generation assigns only eligible loans and caps each worker at six days per week', async () => {
    const context = uygulama();
    context.confirm = () => true;
    personelSayisi(context, 7, 5);
    vm.runInContext(`
        personeller.forEach((p, i) => { p.joker = i < 3; p.marketYetkinlik = 'ikisi_de'; });
        marketPersoneller = [
            {isim:'M0', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:1},
            {isim:'M1', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:1},
            {isim:'M2', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:2}
        ];
        $('baslangicTarihi').value = '2026-11-16';
        $('gunSayisi').value = '7';
        $('hafizaKullan').value = 'hayir';
        $('marketBaslangicTarihi').value = '2026-11-16';
        $('marketHaftaSayisi').value = '1';
        vardiyaOlusturYeni = ((uret) => (...args) => uret(...args, 2))(vardiyaOlusturYeni);
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    const market = vm.runInContext('marketVardiyalarGuncel', context);
    const fuel = vm.runInContext('vardiyalarGuncel', context);
    assert.equal(fuel.length, 7);
    assert.equal(market.length, 7);
    const lent = vm.runInContext(
        'marketVardiyalarGuncel.flatMap(v => Object.values(marketAlanlari(v)).flat().filter(p => p?.odunc).map(p => p.isim))',
        context
    );
    assert.equal(lent.length, 3);
    assert.ok(lent.every(name => vm.runInContext(`personelJokerMi(personelBul(${JSON.stringify(name)}))`, context)));
    assert.equal(vm.runInContext('marketIzinliler(marketVardiyalarGuncel[0]).length', context), 2);
    assert.equal(vm.runInContext("Object.values(marketAlanlari(marketVardiyalarGuncel[0])).flat().filter(p => p?.odunc).length", context), 2);
    assert.ok(vm.runInContext('marketVardiyalarGuncel.every(v => marketUcVardiyaTam(v))', context));
    assert.ok(vm.runInContext('marketVardiyalarGuncel.filter(v => marketIzinliler(v).length).every(v => Object.values(marketAlanlari(v)).flat().some(p => p?.odunc || p?.gecici))', context));
    const izinGunleri = vm.runInContext('marketKalici().map(p => p.izinGunu)', context);
    assert.ok(izinGunleri.every(Number.isInteger));
    assert.ok([...new Set(izinGunleri)].every(gun => izinGunleri.filter(value => value === gun).length <= 2));
    for (const name of vm.runInContext('marketKalici().map(p => p.isim)', context)) {
        assert.equal(vm.runInContext(`marketVardiyalarGuncel.filter(v => marketIzinliler(v).some(p => p.isim === ${JSON.stringify(name)})).length`, context), 1);
    }
    assert.ok(vm.runInContext('vardiyalarGuncel.every(v => gunlukDinlenmeDurumu(v).yedek.length === 0)', context));
    for (const name of vm.runInContext('personeller.map(p => p.isim)', context)) {
        assert.equal(vm.runInContext(`vardiyalarGuncel.filter(v => haftalikIzinIsimleri(v).includes(${JSON.stringify(name)})).length`, context), 1);
    }
    for (const name of vm.runInContext(
        'personeller.concat(marketPersoneller).map(p => p.isim)', context
    )) {
        assert.ok(vm.runInContext(`ortakCalismaGunuSayisi(${JSON.stringify(name)}, new Date(2026, 10, 16), new Date(2026, 10, 16))`, context) <= 6);
    }
});

test('joint schedule covers two market leave workers with two different one-day Joker loans', () => {
    const context = uygulama();
    vm.runInContext(`
        marketPersoneller = [
            {isim:'A', cinsiyet:'E', yetkinlik:'ikisi_de'},
            {isim:'B', cinsiyet:'E', yetkinlik:'ikisi_de'},
            {isim:'C', cinsiyet:'E', yetkinlik:'ikisi_de'}
        ];
        marketPersoneller.forEach(p => { p.izinTercihi = null; });
        personeller = ['J0','J1','J2'].map(isim => ({
            isim, cinsiyet:'E', yetkinlik:'hepsi', aktif:true, joker:true,
            marketYetkinlik:'ikisi_de'
        }));
        const baslangic = new Date(2026, 10, 16);
        marketSonBaslangic = baslangic;
        marketSonHafta = 1;
        const izinGunleri = { A: 1, B: 1, C: 2 };
        const marketSonuc = marketVardiyaOlustur(1, baslangic, izinGunleri, true);
        if (marketSonuc.hata) throw new Error(marketSonuc.hata);
        marketVardiyalarGuncel = marketSonuc.vardiyalar;
        const sonuc = ortakMarketYenidenPlanla(
            marketSonuc.vardiyalar, baslangic, marketSonuc.oncekiDonemVardiyasi, () => ({ vardiyalar: [] })
        );
        window.marketBirlesikSonuc = sonuc;
    `, context);
    assert.equal(vm.runInContext('window.marketBirlesikSonuc.hata', context), null);
    assert.equal(vm.runInContext("marketIzinliler(marketVardiyalarGuncel[0]).length", context), 2);
    assert.equal(vm.runInContext("Object.values(marketAlanlari(marketVardiyalarGuncel[0])).flat().filter(p => p?.odunc).length", context), 2);
    assert.ok(vm.runInContext('marketVardiyalarGuncel.every(marketUcVardiyaTam)', context));
    for (const isim of ['J0', 'J1', 'J2']) {
        assert.equal(vm.runInContext(`marketVardiyalarGuncel.filter(v => Object.values(marketAlanlari(v)).flat().some(p => p?.odunc && p.isim === ${JSON.stringify(isim)})).length`, context), 1);
    }
});

test('joint generation stops immediately when the plan needs more distinct Jokers than available', () => {
    const context = uygulama();
    vm.runInContext(`
        marketPersoneller = ['A','B','C'].map(isim =>
            ({isim, cinsiyet:'E', yetkinlik:'ikisi_de'}));
        personeller = [{
            isim:'J0', cinsiyet:'E', yetkinlik:'hepsi', aktif:true,
            joker:true, marketYetkinlik:'ikisi_de'
        }];
        const baslangic = new Date(2026, 11, 7);
        marketSonBaslangic = baslangic;
        marketVardiyalarGuncel = [0, 1, 2].map((gun, izinli) => {
            const calisanlar = marketPersoneller.filter((_, i) => i !== izinli);
            return {
                tarih:gunEkle(baslangic, gun), tip:'izin_gunu',
                gecePersonel:calisanlar[0], gunduzPersonel:calisanlar[1],
                izinli:marketPersoneller[izinli]
            };
        });
        window.marketTaslak = marketVardiyalarGuncel.slice();
    `, context);
    const sonuc = vm.runInContext(
        'ortakMarketYenidenPlanla(window.marketTaslak, marketSonBaslangic, {}, () => ({vardiyalar:[]}))',
        context
    );
    assert.match(sonuc.hata, /3 farklı Joker gerekiyor.*yalnızca 1 Joker var/);
    assert.equal(vm.runInContext('marketVardiyalarGuncel.length', context), 3);
    assert.equal(vm.runInContext('marketVardiyalarGuncel.every(v => v.tip === "izin_gunu")', context), true);
});

test('iki haftalık ortak planda herkes haftada bir izin alır ve boşta personel kalmaz', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    personelSayisi(context, 7, 5);
    vm.runInContext(`
        personeller.slice(0, 6).forEach(p => { p.marketGorevli = true; p.marketYetkinlik = 'ikisi_de'; });
        marketPersoneller = [
            {isim:'M0', cinsiyet:'E', yetkinlik:'ikisi_de', izinGunu:1},
            {isim:'M1', cinsiyet:'E', yetkinlik:'ikisi_de', izinGunu:2},
            {isim:'M2', cinsiyet:'E', yetkinlik:'ikisi_de', izinGunu:0}
        ];
        $('baslangicTarihi').value = '2026-11-16';
        $('gunSayisi').value = '14';
        $('hafizaKullan').value = 'hayir';
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.deepEqual(alerts, []);
    assert.equal(vm.runInContext('vardiyalarGuncel.length', context), 14);
    assert.ok(vm.runInContext('vardiyalarGuncel.every(v => gunlukDinlenmeDurumu(v).yedek.length === 0)', context));
    assert.ok(vm.runInContext('marketVardiyalarGuncel.every(marketUcVardiyaTam)', context));
    assert.equal(vm.runInContext('ortakDinlenmeHatasi(vardiyalarGuncel, marketVardiyalarGuncel, new Date(2026, 10, 16))', context), null);
    for (const isim of vm.runInContext('personeller.map(p => p.isim)', context)) {
        for (let hafta = 0; hafta < 2; hafta++) {
            assert.equal(vm.runInContext(`vardiyalarGuncel.slice(${hafta * 7}, ${hafta * 7 + 7}).filter(v => haftalikIzinIsimleri(v).includes(${JSON.stringify(isim)})).length`, context), 1);
        }
    }
    for (const v of vm.runInContext('vardiyalarGuncel', context)) {
        if (v.haftalikIzinliler.length === 2) {
            assert.equal(vm.runInContext(`!(personelBul(${JSON.stringify(v.haftalikIzinliler[0])}).cinsiyet === 'K' && personelBul(${JSON.stringify(v.haftalikIzinliler[1])}).cinsiyet === 'K')`, context), true);
        }
    }
});

test('ilk 12 otomatik market izin planı kurulamazsa sonraki planlar da denenir', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    personelSayisi(context, 7, 5);
    vm.runInContext(`
        personeller.slice(0, 3).forEach(p => { p.marketGorevli = true; p.marketYetkinlik = 'ikisi_de'; });
        marketPersoneller = [
            {isim:'M0', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:null},
            {isim:'M1', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:null},
            {isim:'M2', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:null}
        ];
        let denemeSayisi = 0;
        marketVardiyaOlustur = ((uret) => (hafta, baslangic, izinGunleri) => {
            denemeSayisi++;
            return denemeSayisi > 12 ? uret(hafta, baslangic, izinGunleri)
                : {hata:'Bu izin planı kurulamıyor.'};
        })(marketVardiyaOlustur);
        $('baslangicTarihi').value = '2026-12-07';
        $('gunSayisi').value = '7';
        $('hafizaKullan').value = 'hayir';
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.deepEqual(alerts, []);
    assert.ok(vm.runInContext('denemeSayisi > 12', context));
    assert.ok(vm.runInContext('marketVardiyalarGuncel.every(marketUcVardiyaTam)', context));
    assert.equal(vm.runInContext('ortakDinlenmeHatasi(vardiyalarGuncel, marketVardiyalarGuncel, new Date(2026, 11, 7))', context), null);
});

test('geçersiz ara taslak tam dönem yeniden planlanır ve eksik vardiya gösterilmez', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    personelSayisi(context, 7, 5);
    vm.runInContext(`
        personeller.slice(0, 3).forEach(p => { p.marketGorevli = true; p.marketYetkinlik = 'ikisi_de'; });
        marketPersoneller = ['M0','M1','M2'].map(isim =>
            ({isim, cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:null}));
        let taslakEksikBirakildi = false;
        marketGunuKur = ((kur) => (...args) => {
            if (!taslakEksikBirakildi) { taslakEksikBirakildi = true; return null; }
            return kur(...args);
        })(marketGunuKur);
        $('baslangicTarihi').value = '2026-12-07';
        $('gunSayisi').value = '7';
        $('hafizaKullan').value = 'hayir';
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.deepEqual(alerts, []);
    assert.ok(vm.runInContext('taslakEksikBirakildi', context));
    assert.equal(vm.runInContext('marketVardiyalarGuncel.length', context), 7);
    assert.ok(vm.runInContext('marketVardiyalarGuncel.every(marketUcVardiyaTam)', context));
    assert.equal(vm.runInContext('ortakDinlenmeHatasi(vardiyalarGuncel, marketVardiyalarGuncel, new Date(2026, 11, 7))', context), null);
});

test('fotoğraftaki market yetkinlikleriyle izin dönüşünde gündüze izin verilerek iki haftalık ortak plan oluşturulur', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    vm.runInContext(`
        personeller = [
            ...['SİNAN','SABRİ','ALİ','OKAN','HÜSEYİN','FUAT','FUAT GAZİ'].map(isim =>
                ({isim, cinsiyet:'E', yetkinlik:'hepsi'})),
            {isim:'MEHMET', cinsiyet:'E', yetkinlik:'hepsi', marketGorevli:true, marketYetkinlik:'ikisi_de'},
            ...['GÜLCAN','NESİBE'].map(isim => ({isim, cinsiyet:'K', yetkinlik:'hepsi'})),
            {isim:'YONCA', cinsiyet:'K', yetkinlik:'sabah_aksam'},
            {isim:'ÖZLEM', cinsiyet:'K', yetkinlik:'sabah_aksam', marketGorevli:true, marketYetkinlik:'sadece_gunduz'}
        ];
        personeller.filter(p => p.isim !== 'MEHMET' && p.isim !== 'ÖZLEM').slice(0, 4)
            .forEach(p => { p.marketGorevli = true; p.marketYetkinlik = 'ikisi_de'; });
        marketPersoneller = [
            {isim:'HAŞİM', cinsiyet:'E', yetkinlik:'sadece_gece', izinTercihi:null, izinDonusuGunduz:true},
            {isim:'ONUR', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:null},
            {isim:'EMRAH', cinsiyet:'E', yetkinlik:'sadece_gunduz', izinTercihi:null}
        ];
        localStorage.setItem('guzelel_market_takvim_2026-11-30_1', JSON.stringify([{
            tarih:'2026-12-06', tip:'normal', gece8:[marketPersoneller[0]],
            sabah8:[marketPersoneller[2]], aksam8:[marketPersoneller[1]], izinli:null
        }]));
        $('baslangicTarihi').value = '2026-12-07';
        $('gunSayisi').value = '14';
        $('hafizaKullan').value = 'hayir';
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.deepEqual(alerts, []);
    assert.equal(vm.runInContext('vardiyalarGuncel.length', context), 14);
    assert.ok(vm.runInContext('marketVardiyalarGuncel.every(marketUcVardiyaTam)', context));
    assert.equal(vm.runInContext('ortakDinlenmeHatasi(vardiyalarGuncel, marketVardiyalarGuncel, new Date(2026, 11, 7))', context), null);
    assert.notEqual(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', context), 'ONUR');
    for (const isim of ['HAŞİM', 'ONUR', 'EMRAH']) {
        for (let hafta = 0; hafta < 2; hafta++) {
            assert.equal(vm.runInContext(`marketVardiyalarGuncel.slice(${hafta * 7}, ${hafta * 7 + 7}).filter(v => marketIzinliler(v).some(p => p.isim === ${JSON.stringify(isim)})).length`, context), 1);
        }
    }
    for (let gun = 0; gun < 13; gun++) {
        if (vm.runInContext(`marketIzinliler(marketVardiyalarGuncel[${gun}]).some(p => p.isim === 'HAŞİM')`, context)) {
            assert.ok(vm.runInContext(`['sabah8','aksam8'].some(t => marketVardiyalarGuncel[${gun + 1}][t][0].isim === 'HAŞİM')`, context));
        }
    }
});

test('joint generation reads the previous week from cloud and respects Sunday shifts on Monday', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    personelSayisi(context, 7, 5);
    vm.runInContext(`
        personeller.slice(0, 3).forEach(p => { p.marketGorevli = true; p.marketYetkinlik = 'ikisi_de'; });
        marketPersoneller = [
            {isim:'ONUR', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:3},
            {isim:'EMRAH', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:2},
            {isim:'HASIM', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:0}
        ];
        $('baslangicTarihi').value = '2026-12-07';
        $('gunSayisi').value = '7';
        $('hafizaKullan').value = 'hayir';
        db = {};
        doc = (_db, name, key) => ({name, key});
        getDoc = async () => ({exists: () => false});
        collection = (_db, name) => name;
        getDocs = async name => ({
            docs: name === 'takvimler' ? [{
                id:'guzelel_takvim_2026-11-30_7',
                data: () => ({data:[{tarih:'2026-12-06T00:00:00', gece:[], sabah:[], aksam:['E0']}]})
            }] : [{
                id:'guzelel_market_takvim_2026-11-30_1',
                data: () => ({data:[{tarih:'2026-12-06T00:00:00', tip:'normal',
                    gece8:[marketPersoneller[2]], sabah8:[marketPersoneller[1]],
                    aksam8:[marketPersoneller[0]], izinli:null}]})
            }]
        });
        veriKaydet = async () => {};
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);

    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.deepEqual(alerts, []);
    assert.equal(vm.runInContext('marketVardiyalarGuncel.length', context), 7);
    assert.notEqual(vm.runInContext('marketVardiyalarGuncel[0].gece8[0].isim', context), 'ONUR');
    assert.ok(!vm.runInContext("vardiyalarGuncel[0].gece.includes('E0')", context));
    assert.equal(vm.runInContext("ortakDinlenmeHatasi(vardiyalarGuncel, marketVardiyalarGuncel, new Date(2026, 11, 7))", context), null);
});

test('joint generation preserves current schedules if the previous week cannot be read from cloud', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    vm.runInContext(`
        $('baslangicTarihi').value = '2026-12-07';
        $('gunSayisi').value = '7';
        db = {};
        doc = () => ({});
        getDoc = async () => ({exists: () => false});
        collection = () => ({});
        getDocs = async () => { throw new Error('bağlantı hatası'); };
        vardiyalarGuncel = [{tarih:new Date(2026, 11, 6), gece:['ESKİ']}];
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.match(alerts.at(-1), /Önceki dönemin vardiyaları kontrol edilemedi/);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', context), 'ESKİ');
});

test('joint backup plans rotate through selected market-capable petrol staff', () => {
    const context = uygulama();
    personelSayisi(context, 12, 0);
    vm.runInContext(`
        personeller.slice(0, 4).forEach(p => {
            p.marketGorevli = true;
            p.marketYetkinlik = 'ikisi_de';
        });
        marketPersoneller = [
            {isim:'M0', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:2},
            {isim:'M1', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:3},
            {isim:'M2', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:0}
        ];
        marketVardiyalarGuncel = marketVardiyaOlustur(1, new Date(2026, 11, 7)).vardiyalar;
    `, context);
    const planlar = vm.runInContext(
        'ortakOduncPlanlariniOlustur(7, new Date(2026, 11, 7))', context
    );
    const saliAdaylari = new Set(planlar.map(plan => plan['2026-12-08']));
    assert.ok(planlar.length > 1);
    assert.deepEqual([...saliAdaylari].sort(), ['E0', 'E1', 'E2', 'E3']);
    assert.ok(planlar.every(plan => Object.values(plan).every(isim => /^E[0-3]$/.test(isim))));
});

test('market izininde seçilen ödünç personel uygun değilse sıradaki uygun kişi denenir', () => {
    const context = uygulama();
    personelSayisi(context, 2, 0);
    vm.runInContext(`
        personeller[0].marketGorevli = true;
        personeller[0].marketYetkinlik = 'sadece_gece';
        personeller[1].marketGorevli = true;
        personeller[1].marketYetkinlik = 'sadece_gunduz';
        marketPersoneller = ['M0','M1','M2'].map(isim =>
            ({isim, cinsiyet:'E', yetkinlik:'ikisi_de'}));
        marketSonBaslangic = new Date(2026, 11, 7);
        const onceki = new Date(2026, 11, 7);
        const izinTarihi = new Date(2026, 11, 8);
        const sonraki = new Date(2026, 11, 9);
        marketVardiyalarGuncel = [
            {tarih:onceki, tip:'normal', gece8:[marketPersoneller[0]],
                sabah8:[marketPersoneller[1]], aksam8:[{...personeller[0], odunc:true}]},
            {tarih:izinTarihi, tip:'izin_gunu',
                gecePersonel:marketPersoneller[1], gunduzPersonel:marketPersoneller[2],
                izinli:marketPersoneller[0]},
            {tarih:sonraki, tip:'normal', gece8:[marketPersoneller[0]],
                sabah8:[marketPersoneller[1]], aksam8:[marketPersoneller[2]]}
        ];
    `, context);
    const sonuc = vm.runInContext(`
        ortakMarketOduncleriniUygula(
            {'2026-12-08':'E0'}, false, {}, () => ({vardiyalar:[{}]})
        )
    `, context);
    assert.equal(sonuc.hata, null);
    assert.ok(vm.runInContext(
        "Object.values(marketAlanlari(marketVardiyalarGuncel[1])).flat().some(p => p?.isim === 'E1')",
        context
    ));
    assert.ok(!vm.runInContext(
        "Object.values(marketAlanlari(marketVardiyalarGuncel[1])).flat().some(p => p?.isim === 'E0')",
        context
    ));
});

test('uygun ödünç personel yoksa ortak çizelge değiştirilmeden açıklayıcı hata döner', () => {
    const context = uygulama();
    personelSayisi(context, 1, 0);
    vm.runInContext(`
        personeller[0].marketGorevli = true;
        personeller[0].marketYetkinlik = 'sadece_gece';
        marketPersoneller = ['M0','M1','M2'].map(isim =>
            ({isim, cinsiyet:'E', yetkinlik:'ikisi_de'}));
        marketSonBaslangic = new Date(2026, 11, 7);
        const onceki = new Date(2026, 11, 7);
        const izinTarihi = new Date(2026, 11, 8);
        marketVardiyalarGuncel = [
            {tarih:onceki, tip:'normal', gece8:[marketPersoneller[0]],
                sabah8:[marketPersoneller[1]], aksam8:[{...personeller[0], odunc:true}]},
            {tarih:izinTarihi, tip:'izin_gunu',
                gecePersonel:marketPersoneller[1], gunduzPersonel:marketPersoneller[2],
                izinli:marketPersoneller[0]}
        ];
    `, context);
    const sonuc = vm.runInContext(`
        ortakMarketOduncleriniUygula({'2026-12-08':'E0'}, false, {})
    `, context);
    assert.match(sonuc.hata, /1 farklı Joker gerekiyor.*yalnızca 0 Joker var/);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[1].tip', context), 'izin_gunu');
    assert.equal(vm.runInContext('marketVardiyalarGuncel[1].gecePersonel.isim', context), 'M1');
});

test('market izin dönüşünde sabit gece taslağı engel olursa sonraki gün yeniden planlanır', () => {
    const context = uygulama();
    personelSayisi(context, 2, 0);
    vm.runInContext(`
        personeller.forEach(p => { p.marketGorevli = true; p.marketYetkinlik = 'ikisi_de'; });
        marketPersoneller = ['M0','M1','M2'].map(isim =>
            ({isim, cinsiyet:'E', yetkinlik:'ikisi_de'}));
        marketSonBaslangic = new Date(2026, 11, 8);
        marketVardiyalarGuncel = [
            {tarih:new Date(2026, 11, 8), tip:'izin_gunu',
                gecePersonel:marketPersoneller[1], gunduzPersonel:marketPersoneller[2],
                izinli:marketPersoneller[0]},
            {tarih:new Date(2026, 11, 9), tip:'normal', gece8:[marketPersoneller[0]],
                sabah8:[marketPersoneller[1]], aksam8:[marketPersoneller[2]], izinli:null}
        ];
        var orijinalMarket = marketVardiyalarGuncel.slice();
        var benzinTest = () => {
            const benzin = marketVardiyalarGuncel.map(v => ({
                tarih:v.tarih, gece:[], sabah:[], aksam:[], araSabah:[], araAksam:[], izinli:[]
            }));
            const hata = ortakDinlenmeHatasi(benzin, marketVardiyalarGuncel, marketSonBaslangic);
            return hata ? {hata} : {vardiyalar:benzin};
        };
    `, context);
    const eski = vm.runInContext("ortakMarketOduncleriniUygula({'2026-12-08':'E0'}, false, {}, benzinTest)", context);
    assert.ok(eski.hata);
    const yeni = vm.runInContext('ortakMarketYenidenPlanla(orijinalMarket, marketSonBaslangic, {}, benzinTest)', context);
    assert.equal(yeni.hata, null);
    assert.ok(vm.runInContext('marketVardiyalarGuncel.every(marketUcVardiyaTam)', context));
    assert.notEqual(vm.runInContext('marketVardiyalarGuncel[1].gece8[0].isim', context), 'M0');
    assert.equal(vm.runInContext('ortakDinlenmeHatasi', context)(yeni.benzinSonuc.vardiyalar,
        vm.runInContext('marketVardiyalarGuncel', context), vm.runInContext('marketSonBaslangic', context)), null);
});

test('iki market adayıyla birleşik plan sabit taslağı yeniden düzenleyerek oluşturulur', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    personelSayisi(context, 7, 5);
    vm.runInContext(`
        personeller.slice(0, 3).forEach(p => { p.marketGorevli = true; p.marketYetkinlik = 'ikisi_de'; });
        marketPersoneller = ['M0','M1','M2'].map(isim =>
            ({isim, cinsiyet:'E', yetkinlik:'ikisi_de'}));
        $('baslangicTarihi').value = '2026-12-07';
        $('gunSayisi').value = '7';
        $('hafizaKullan').value = 'hayir';
        marketVardiyaOlustur = (_hafta, baslangic) => ({
            izinGunleri:{M0:1,M1:3,M2:5}, oncekiDonemVardiyasi:{},
            vardiyalar:Array.from({length:7}, (_, i) => {
                const tarih = gunEkle(baslangic, i);
                const izin = [0,2,4].indexOf(i);
                if (izin !== -1) {
                    const calisanlar = marketPersoneller.filter((_, n) => n !== izin);
                    return {tarih, tip:'izin_gunu', gecePersonel:calisanlar[0],
                        gunduzPersonel:calisanlar[1], izinli:marketPersoneller[izin]};
                }
                return {tarih, tip:'normal', gece8:[marketPersoneller[0]],
                    sabah8:[marketPersoneller[1]], aksam8:[marketPersoneller[2]], izinli:null};
            })
        });
        var yenidenPlanlandi = false;
        ortakMarketYenidenPlanla = ((fn) => (...args) => { yenidenPlanlandi = true; return fn(...args); })(ortakMarketYenidenPlanla);
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.deepEqual(alerts, []);
    assert.equal(vm.runInContext('yenidenPlanlandi', context), true);
    assert.equal(vm.runInContext('vardiyalarGuncel.length', context), 7);
    assert.ok(vm.runInContext('marketVardiyalarGuncel.every(marketUcVardiyaTam)', context));
    assert.equal(vm.runInContext('ortakDinlenmeHatasi(vardiyalarGuncel, marketVardiyalarGuncel, new Date(2026, 11, 7))', context), null);
    for (const isim of vm.runInContext('personeller.map(p => p.isim)', context)) {
        assert.equal(vm.runInContext(`vardiyalarGuncel.filter(v => haftalikIzinIsimleri(v).includes(${JSON.stringify(isim)})).length`, context), 1);
    }
});

test('joint generation uses each Joker on at most one market day and preserves rest', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    personelSayisi(context, 7, 5);
    vm.runInContext(`
        personeller.slice(0, 3).forEach(p => {
            p.marketGorevli = true;
            p.marketYetkinlik = 'ikisi_de';
        });
        marketPersoneller = [
            {isim:'M0', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:2},
            {isim:'M1', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:3},
            {isim:'M2', cinsiyet:'E', yetkinlik:'ikisi_de', izinTercihi:0}
        ];
        $('baslangicTarihi').value = '2026-12-07';
        $('gunSayisi').value = '7';
        $('hafizaKullan').value = 'hayir';
        $('marketBaslangicTarihi').value = '2026-12-07';
        $('marketHaftaSayisi').value = '1';
        const vardiyaUretici = vardiyaOlusturYeni;
        vardiyaOlusturYeni = (gunSayisi, baslangic, hafiza) =>
            vardiyaUretici(gunSayisi, baslangic, hafiza, 1);
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
        let marketAtamalariOncedenHazir = false;
        vardiyaOlusturYeni = ((uret) => (...args) => {
            marketAtamalariOncedenHazir = marketVardiyalarGuncel.every(marketUcVardiyaTam)
                && marketVardiyalarGuncel.some(v =>
                    Object.values(marketAlanlari(v)).flat().some(p => p?.odunc));
            return uret(...args);
        })(vardiyaOlusturYeni);
        window.marketAtamalariOncedenHazir = () => marketAtamalariOncedenHazir;
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.equal(vm.runInContext('window.marketAtamalariOncedenHazir()', context), true);
    assert.ok(vm.runInContext(
        'marketVardiyalarGuncel.every(v => marketUcVardiyaTam(v))', context
    ));
    const borclular = vm.runInContext(
        'marketVardiyalarGuncel.flatMap(v => Object.values(marketAlanlari(v)).flat().filter(p => p?.odunc).map(p => p.isim))',
        context
    );
    assert.equal(borclular.length, 3);
    assert.equal(new Set(borclular).size, 3, 'each borrowed Joker covers only one day');
    assert.ok(vm.runInContext(
        "Object.values(marketAlanlari(marketVardiyalarGuncel[2])).flat().some(p => p?.odunc)",
        context
    ), 'Wednesday December 9 should receive an eligible petrol-station loan');
    assert.equal(alerts.length, 0);
    for (const isim of borclular) {
        assert.ok(vm.runInContext(
            `ortakCalismaGunuSayisi(${JSON.stringify(isim)}, new Date(2026, 11, 7), new Date(2026, 11, 7)) <= 6`,
            context
        ));
    }
    for (let gun = 0; gun < 7; gun++) {
        const date = vm.runInContext(`marketVardiyalarGuncel[${gun}].tarih`, context);
        const borrowed = vm.runInContext(`Object.values(marketAlanlari(marketVardiyalarGuncel[${gun}]))
            .flat().find(p => p?.odunc)`, context);
        if (!borrowed) continue;
        for (const neighbor of [gun - 1, gun + 1]) {
            if (neighbor < 0 || neighbor >= 7) continue;
            const fuelShift = vm.runInContext(
                `gundekiVardiya(vardiyalarGuncel[${neighbor}], ${JSON.stringify(borrowed.isim)})`,
                context
            );
            if (!fuelShift) continue;
            const marketShift = vm.runInContext(
                `marketOncekiVardiyalar(marketVardiyalarGuncel[${gun}])[${JSON.stringify(borrowed.isim)}]`,
                context
            );
            const allowed = neighbor < gun
                ? vm.runInContext(`dinlenmeYeterli(${JSON.stringify(fuelShift)}, ${JSON.stringify(marketShift)})`, context)
                : vm.runInContext(`dinlenmeYeterli(${JSON.stringify(marketShift)}, ${JSON.stringify(fuelShift)})`, context);
            assert.equal(allowed, true, `${borrowed.isim} needs enough rest around ${date}`);
        }
    }
});

test('joint generation does not leave two-person market shifts when no eligible petrol backup exists', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    context.confirm = () => true;
    personelSayisi(context, 7, 5);
    vm.runInContext(`
        marketPersoneller = [
            {isim:'M0', cinsiyet:'E', yetkinlik:'ikisi_de', izinGunu:1},
            {isim:'M1', cinsiyet:'E', yetkinlik:'ikisi_de', izinGunu:2},
            {isim:'M2', cinsiyet:'E', yetkinlik:'ikisi_de', izinGunu:0}
        ];
        $('baslangicTarihi').value = '2026-11-16';
        $('gunSayisi').value = '7';
        $('hafizaKullan').value = 'hayir';
        takvimOku = async () => null;
        vardiyalarGuncel = [{tarih:new Date(2026, 10, 15), gece:['ESKİ'], sabah:[], aksam:[]}];
        marketVardiyalarGuncel = [{tarih:new Date(2026, 10, 15), tip:'normal', gece8:[], sabah8:[], aksam8:[]}];
        vardiyaOlusturYeni = ((uret) => (...args) => uret(...args, 2))(vardiyaOlusturYeni);
        takvimiGoster = () => {};
        marketTabloyuGoster = () => {};
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.match(alerts.at(-1), /Tüm otomatik market izin günü seçenekleri denendi/);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', context), 'ESKİ');
    assert.equal(vm.runInContext('marketVardiyalarGuncel.length', context), 1);
});

test('joint generation rejects partial weeks without changing current schedules', async () => {
    const context = uygulama();
    const alerts = [];
    context.alert = message => alerts.push(message);
    vm.runInContext(`
        $('baslangicTarihi').value = '2026-11-16';
        $('gunSayisi').value = '8';
        vardiyalarGuncel = [{gece:['ESKİ']}];
    `, context);
    await vm.runInContext('ortakTakvimOlustur()', context);
    assert.match(alerts[0], /7’nin katı/);
    assert.equal(vm.runInContext('vardiyalarGuncel[0].gece[0]', context), 'ESKİ');
});

test('one selected period opens both saved schedules together', async () => {
    const context = uygulama();
    const fuel = Array.from({ length: 7 }, (_, i) => ({
        tarih: new Date(Date.UTC(2026, 10, 16 + i)).toISOString(),
        gece: ['G'], sabah: ['S'], aksam: ['A'], araSabah: [], araAksam: [],
        haftalikIzinli: 'I', haftalikIzinliler: ['I'], izinli: ['I']
    }));
    const market = Array.from({ length: 7 }, (_, i) => ({
        tip: 'normal', tarih: new Date(Date.UTC(2026, 10, 16 + i)).toISOString(),
        gece8: [{ isim: 'M0' }], sabah8: [{ isim: 'M1' }], aksam8: [{ isim: 'M2' }]
    }));
    context.saved.set('guzelel_takvim_2026-11-16_7', JSON.stringify(fuel));
    context.saved.set('guzelel_market_takvim_2026-11-16_1', JSON.stringify(market));
    vm.runInContext(`
        marketPersoneller = [
            {isim:'M0', cinsiyet:'E', yetkinlik:'ikisi_de'},
            {isim:'M1', cinsiyet:'E', yetkinlik:'ikisi_de'},
            {isim:'M2', cinsiyet:'E', yetkinlik:'ikisi_de'}
        ];
        $('baslangicTarihi').value = '2026-11-16';
        $('gunSayisi').value = '7';
    `, context);
    await vm.runInContext('ortakTakvimYukle()', context);
    assert.equal(vm.runInContext('vardiyalarGuncel.length', context), 7);
    assert.equal(vm.runInContext('marketVardiyalarGuncel.length', context), 7);
    assert.equal(vm.runInContext('marketSonHafta', context), 1);
});
