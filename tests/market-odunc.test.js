const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function uygulama() {
    const mesajlar = [];
    const elemanlar = new Map();
    const document = {
        getElementById(id) {
            if (!elemanlar.has(id)) elemanlar.set(id, { innerHTML: '', style: {} });
            return elemanlar.get(id);
        },
        querySelectorAll: () => []
    };
    const context = vm.createContext({
        document, window: { addEventListener() {} }, console,
        alert: mesaj => mesajlar.push(mesaj)
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), context);
    vm.runInContext(`
        const kisi = (isim) => ({ isim, cinsiyet: 'E', yetkinlik: 'ikisi_de' });
        marketPersoneller = [kisi('A'), kisi('B'), kisi('C')];
        personeller = [
            { isim: 'D', cinsiyet: 'E', yetkinlik: 'hepsi', marketGorevli: true, marketYetkinlik: 'ikisi_de' },
            { isim: 'E', cinsiyet: 'E', yetkinlik: 'hepsi', marketGorevli: true, marketYetkinlik: 'ikisi_de' }
        ];
        const tarih = new Date(2026, 10, 18);
        marketVardiyalarGuncel = [{
            tarih, tip: 'izin_gunu', gecePersonel: marketPersoneller[0],
            gunduzPersonel: marketPersoneller[1], izinli: marketPersoneller[2]
        }];
        vardiyalarGuncel = [-1, 0, 1].map(n => ({
            tarih: gunEkle(tarih, n), gece: [], araSabah: [], sabah: [], araAksam: [], aksam: [],
            haftalikIzinli: 'E', ekIzinliler: [], yedek: ['D'], izinli: ['E']
        }));
    `, context);
    return { context, mesajlar, elemanlar };
}

test('ödünç düğmesi üç kişiyle tamamlanmamış market izin günlerinde görünür', () => {
    const { context, elemanlar } = uygulama();
    vm.runInContext('marketTabloyuGoster(marketVardiyalarGuncel)', context);
    assert.match(elemanlar.get('marketTabloAlan').innerHTML, /Benzinlikten ödünç ekle/);
});

test('ödünç personel uygun yerleşime atanır ve kayıtlı çizelgeden yeniden yüklenir', () => {
    const { context } = uygulama();
    vm.runInContext('marketOduncEkle(0, personeller[0])', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'normal');
    assert.equal(vm.runInContext('Object.values(marketAlanlari(marketVardiyalarGuncel[0])).flat().filter(p => p.odunc).length', context), 1);
    assert.equal(vm.runInContext('marketNormalize(marketKayitVerisi())[0].tip', context), 'normal');
    assert.equal(vm.runInContext('Object.keys(marketOduncHaritasi(marketVardiyalarGuncel[0].tarih))[0]', context), 'D');
});

test('market ödünç menüsü yalnız o gün benzinlikte yedek görünenleri sunar', () => {
    const { context } = uygulama();
    vm.runInContext(`
        personeller = [
            { isim: 'FUAT', cinsiyet: 'E', yetkinlik: 'hepsi', marketGorevli: true, marketYetkinlik: 'ikisi_de' },
            { isim: 'ÖZLEM', cinsiyet: 'K', yetkinlik: 'hepsi', marketGorevli: true, marketYetkinlik: 'ikisi_de' }
        ];
        vardiyalarGuncel[1].haftalikIzinli = 'FUAT';
        vardiyalarGuncel[1].izinli = ['FUAT'];
        vardiyalarGuncel[1].yedek = ['ÖZLEM'];
        menuAc = (anchor, secenekler) => { sonMenu = secenekler; };
        marketOduncEkleDropdown({ dataset: { gun: '0' } });
    `, context);

    assert.equal(vm.runInContext('sonMenu.map(x => x.metin).join("|")', context), '➕ ÖZLEM (benzinlik)');
    vm.runInContext('marketOduncEkle(0, personelBul("FUAT"))', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'izin_gunu');
});

test('yalnız Joker olarak işaretlenen benzinlik personeli ödünç adayı olur', () => {
    const { context } = uygulama();
    vm.runInContext(`
        personeller[0].marketGorevli = true;
        personeller[1].marketGorevli = false;
        menuAc = (_anchor, secenekler) => { sonMenu = secenekler; };
        sonYerlesim = marketOduncYerlesimi(0, personeller[0]);
        marketOduncEkleDropdown({ dataset: { gun: '0' } });
    `, context);
    assert.ok(vm.runInContext('sonYerlesim', context));
    assert.equal(vm.runInContext('sonMenu.map(x => x.metin).join("|")', context), '➕ D (benzinlik)');
});

test('aynı Joker aynı plan içinde yalnızca bir market gününe ödünç verilebilir', () => {
    const { context } = uygulama();
    vm.runInContext(`
        marketVardiyalarGuncel.push({
            tarih: gunEkle(marketVardiyalarGuncel[0].tarih, 1), tip: 'izin_gunu',
            gecePersonel: marketPersoneller[0], gunduzPersonel: marketPersoneller[1],
            izinli: marketPersoneller[2]
        });
        marketOduncEkle(0, personeller[0]);
    `, context);
    assert.equal(vm.runInContext('marketOduncYerlesimi(1, personeller[0])', context), null);
});

test('ödünç adayının market vardiya yetkinliği dikkate alınır', () => {
    const { context } = uygulama();
    vm.runInContext("personeller[0].marketYetkinlik = 'sadece_gece'", context);
    const sonuc = vm.runInContext('marketOduncYerlesimi(0, personeller[0])', context);
    assert.equal(sonuc.tip, 'normal');
    assert.equal(sonuc.gece8[0].isim, 'D');
});

test('benzinlikte aynı gün çalışan veya komşu vardiyaya göre dinlenemeyen personel atanmaz', () => {
    const { context } = uygulama();
    vm.runInContext("vardiyalarGuncel[1].sabah = ['D']", context);
    assert.equal(vm.runInContext('marketOduncYerlesimi(0, personeller[0])', context), null);
    vm.runInContext("vardiyalarGuncel[1].sabah = []; vardiyalarGuncel[0].aksam = ['D']; marketPersoneller[0].yetkinlik = 'sadece_gunduz'; marketPersoneller[1].yetkinlik = 'sadece_gunduz'", context);
    assert.equal(vm.runInContext('marketOduncYerlesimi(0, personeller[0])', context), null);
});

test('ödünç menüsü yalnızca seçilen günün benzinlik çizelgesi olmasını gerektirir', () => {
    const { context, mesajlar } = uygulama();
    vm.runInContext('vardiyalarGuncel.pop(); menuAc = (_anchor, secenekler) => { sonMenu = secenekler; }; marketOduncEkleDropdown({ dataset: { gun: "0" } })', context);
    assert.equal(vm.runInContext('sonMenu.map(x => x.metin).join("|")', context), '➕ D (benzinlik)');
    assert.equal(mesajlar.length, 0);
    vm.runInContext('vardiyalarGuncel = vardiyalarGuncel.filter(v => tarihAnahtar(v.tarih) !== tarihAnahtar(marketVardiyalarGuncel[0].tarih)); marketOduncEkleDropdown({ dataset: { gun: "0" } })', context);
    assert.match(mesajlar[0], /seçilen gün için benzinlik vardiyası/);
});

test('sonraki market gününün dinlenme kuralı ve kayıtlı ödünç korunur', () => {
    const { context } = uygulama();
    vm.runInContext(`
        const g = marketVardiyalarGuncel[0];
        marketVardiyalarGuncel.push({
            tarih: gunEkle(g.tarih, 1), tip: 'normal',
            gece8: [marketPersoneller[0]], sabah8: [marketPersoneller[1]],
            aksam8: [marketPersoneller[2]], izinli: null
        });
        marketOduncEkle(0, personeller[0]);
    `, context);
    assert.equal(vm.runInContext('marketDinlenmeIhlali(0)', context), null);
    assert.notEqual(vm.runInContext("marketVardiyalarGuncel[0].aksam8[0].isim", context), 'A');
    vm.runInContext("marketPersoneller.push({ isim: 'G', gecici: true, baslangic: '2026-11-18', bitis: '2026-11-19' })", context);
    assert.equal(vm.runInContext("marketNormalize(marketKayitVerisi())[0].tip", context), 'normal');
});

test('ödünç kaldırılamazsa market vardiyası iki kişiye düşürülmez', () => {
    const { context, mesajlar } = uygulama();
    vm.runInContext('marketOduncEkle(0, personeller[0]); marketOduncKaldir(0)', context);
    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'normal');
    assert.equal(vm.runInContext('Object.keys(marketOduncHaritasi(marketVardiyalarGuncel[0].tarih)).length', context), 1);
    assert.match(mesajlar.at(-1), /üç kişilik vardiya/);
});

test('birden fazla market izni, birden fazla uygun benzinlik yedeğiyle kapatılabilir', () => {
    const { context } = uygulama();
    vm.runInContext(`
        vardiyalarGuncel.forEach(v => {
            v.haftalikIzinli = '';
            v.izinli = [];
            v.yedek = ['D', 'E'];
        });
        marketIzinliDegistir(0, 'A');
        marketIzinliDegistir(0, 'B', null);
        marketOduncEkle(0, personeller[0]);
        marketOduncEkle(0, personeller[1]);
    `, context);

    assert.equal(vm.runInContext('marketVardiyalarGuncel[0].tip', context), 'normal');
    assert.equal(vm.runInContext('marketIzinliler(marketVardiyalarGuncel[0]).map(p => p.isim).join(",")', context), 'A,B');
    assert.equal(vm.runInContext('Object.values(marketAlanlari(marketVardiyalarGuncel[0])).flat().filter(p => p?.odunc).length', context), 2);
    assert.ok(vm.runInContext('marketNormalize(marketKayitVerisi())', context));
});
