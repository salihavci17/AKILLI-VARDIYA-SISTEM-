const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function uygulama() {
    const mesajlar = [], cizimler = [], yakalananlar = [], acilanlar = [], indirmeler = [];
    const tablolar = {
        '#tabloAlan table': { id: 'benzin', scrollWidth: 1200, offsetWidth: 800 },
        '#marketTabloAlan table': { id: 'market', scrollWidth: 700, offsetWidth: 700 }
    };
    const canvas = {
        getContext: () => ({
            fillRect() {},
            fillText: (...args) => cizimler.push(['baslik', ...args]),
            drawImage: (...args) => cizimler.push(['tablo', ...args])
        }),
        toBlob: callback => callback({ type: 'image/png' })
    };
    const context = vm.createContext({
        document: {
            querySelector: selector => tablolar[selector],
            createElement: type => type === 'canvas' ? canvas : {
                click() { indirmeler.push({ download: this.download, href: this.href }); }
            }
        },
        window: { addEventListener() {}, innerWidth: 400, open: (...args) => acilanlar.push(args) },
        html2canvas: async (table, options) => {
            yakalananlar.push({ table, options });
            return { id: table.id, width: options.width * 2, height: table.id === 'benzin' ? 1000 : 700 };
        },
        URL: { createObjectURL: () => 'blob:resim', revokeObjectURL() {} },
        setTimeout() {},
        console,
        alert: mesaj => mesajlar.push(mesaj)
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), context);
    vm.runInContext(`
        vardiyalarGuncel = [{tarih: new Date(2026, 11, 7)}, {tarih: new Date(2026, 11, 8)}];
        marketVardiyalarGuncel = [{tarih: new Date(2026, 11, 7)}, {tarih: new Date(2026, 11, 8)}];
    `, context);
    return { context, tablolar, canvas, mesajlar, cizimler, yakalananlar, acilanlar, indirmeler };
}

test('iki vardiya tam genişlikte tek resme eklenir ve WhatsApp için indirilir', async () => {
    const u = uygulama();
    await vm.runInContext('whatsappPaylas()', u.context);
    assert.deepEqual(u.yakalananlar.map(x => x.table.id), ['benzin', 'market']);
    assert.deepEqual(u.yakalananlar.map(x => x.options.width), [1200, 700]);
    assert.equal(u.yakalananlar[0].options.ignoreElements({ tagName: 'BUTTON' }), true);
    const alan = { style: {}, scrollLeft: 90 };
    const kopya = { style: {} };
    u.yakalananlar[1].options.onclone({ querySelectorAll: () => [alan] }, kopya);
    assert.equal(alan.style.overflow, 'visible');
    assert.equal(alan.scrollLeft, 0);
    assert.equal(kopya.style.width, '700px');
    assert.deepEqual(u.cizimler.filter(c => c[0] === 'baslik').map(c => c[1]),
        ['BENZİNLİK VARDİYASI', 'MARKET VARDİYASI']);
    assert.deepEqual(u.cizimler.filter(c => c[0] === 'tablo').map(c => c[1].id), ['benzin', 'market']);
    assert.deepEqual(u.indirmeler, [{ download: 'benzinlik_market_vardiya.png', href: 'blob:resim' }]);
    assert.equal(u.acilanlar[0][0], 'https://web.whatsapp.com/');
    assert.match(u.mesajlar[0], /tek resim/);
});

test('eksik veya farklı dönemli çizelgeler paylaşılmaz', async () => {
    const eksik = uygulama();
    delete eksik.tablolar['#marketTabloAlan table'];
    await vm.runInContext('whatsappPaylas()', eksik.context);
    assert.match(eksik.mesajlar[0], /birlikte oluşturun veya açın/);
    assert.equal(eksik.indirmeler.length, 0);

    const farkli = uygulama();
    vm.runInContext('marketVardiyalarGuncel[1].tarih = new Date(2026, 11, 9)', farkli.context);
    await vm.runInContext('whatsappPaylas()', farkli.context);
    assert.match(farkli.mesajlar[0], /tarihleri farklı/);
    assert.equal(farkli.yakalananlar.length, 0);
});

test('resim oluşturulamazsa başarısızlık bildirilir', async () => {
    const u = uygulama();
    u.canvas.toBlob = callback => callback(null);
    await vm.runInContext('whatsappPaylas()', u.context);
    assert.match(u.mesajlar[0], /oluşturulamadı/);
    assert.equal(u.indirmeler.length, 0);
    assert.equal(u.acilanlar.length, 0);
});
