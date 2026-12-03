const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const script = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function uygulama(contentHeight = 700, contentWidth = 1000) {
    let olcek;
    class CSSMediaRule {}
    class CSSPageRule {}
    const printRule = new CSSMediaRule();
    printRule.conditionText = 'print';
    printRule.cssRules = [{ cssText: '.container { display: flex }' }];
    const container = {
        scrollHeight: contentHeight,
        scrollWidth: contentWidth,
        getBoundingClientRect: () => ({ height: contentHeight, width: contentWidth }),
        style: {
            setProperty: (_key, value) => { olcek = value; },
            removeProperty: () => {}
        }
    };
    const context = vm.createContext({
        document: {
            querySelector: () => container,
            styleSheets: [{ cssRules: [printRule] }],
            createElement: () => ({ remove() {} }),
            head: { appendChild() {} }
        },
        CSSMediaRule, CSSPageRule,
        window: { addEventListener() {} },
        console
    });
    vm.runInContext(script, context);
    return { context, olcek: () => olcek };
}

test('print stylesheet places petrol station above market on one A4 landscape page', () => {
    assert.match(styles, /@page\s*\{\s*size:\s*A4 landscape;/);
    assert.match(styles, /#tabloKarti\s*\{\s*order:\s*1;/);
    assert.match(styles, /\.kart:has\(\.market-tablo-wrapper\)\s*\{\s*order:\s*2;/);
    assert.match(styles, /break-inside:\s*avoid/);
});

test('print hides borrowed and extra-leave labels but keeps the staff names', () => {
    assert.match(styles, /\.market-odunc-notu/);
    assert.match(styles, /\.ek-izinli-baslik/);
    assert.match(styles, /\.yedek-aciklama/);
    assert.match(script, /class="market-odunc-notu">\(ödünç\)<\/small>/);
    assert.match(script, /class="ek-izinli-baslik">Ek izinli:/);
    assert.doesNotMatch(page, /Başlangıç ve (hafta|gün) sayısını seçin/);
});

test('print hides annual leave and uses readable, taller schedule rows', () => {
    assert.match(script, /class="yillik-izin-td"/);
    assert.match(styles, /\.vardiya-tablosu th:last-child, \.vardiya-tablosu td:last-child \{\s*display:\s*none !important;/);
    assert.match(styles, /\.vardiya-tablosu, \.market-vardiya-tablosu \{\s*font-size:\s*10pt;/);
    assert.match(styles, /\.vardiya-tablosu tbody tr, \.market-vardiya-tablosu tbody tr \{\s*height:\s*10\.5mm;/);
    assert.match(styles, /font-size:\s*10pt !important;/);
});

test('print wraps staff names and keeps all seven daily rows in both schedules', () => {
    assert.match(styles, /\.personel-etiket, \.market-personel-etiket \{[\s\S]*display:\s*inline-block;[\s\S]*max-width:\s*100%;[\s\S]*overflow-wrap:\s*anywhere;/);
    assert.match(styles, /\.table-container, \.market-tablo-wrapper \{[^}]*overflow:\s*visible/);
    assert.match(styles, /\.vardiya-tablosu tr, \.market-vardiya-tablosu tr \{[^}]*break-inside:\s*avoid/);

    const elemanlar = new Map();
    const document = {
        getElementById(id) {
            if (!elemanlar.has(id)) elemanlar.set(id, { innerHTML: '', style: {} });
            return elemanlar.get(id);
        },
        querySelectorAll: () => []
    };
    const context = vm.createContext({ document, window: { addEventListener() {} }, console });
    vm.runInContext(script, context);
    vm.runInContext(`
        duzenlemeModu = false;
        marketDuzenlemeModu = false;
        etiket = () => '';
        tarihEtiketi = () => 'Tarih';
        gunlukDinlenmeDurumu = () => ({ haftalikIzinliler: [], ekIzinliler: [], yedek: [], yillik: [] });
        marketSaatOzeti = () => '';
        marketIzinliler = () => [];
        marketUcVardiyaTam = () => true;
        marketEtiket = () => '';
        const haftaninGunleri = Array.from({ length: 7 }, (_, index) => new Date(2026, 11, 7 + index));
        tabloyuGoster(haftaninGunleri.map(tarih => ({ tarih })));
        marketTabloyuGoster(haftaninGunleri.map(tarih => ({
            tarih, tip: 'normal', gece8: [], sabah8: [], aksam8: []
        })));
    `, context);

    assert.equal((elemanlar.get('tabloAlan').innerHTML.match(/<tr data-gun=/g) || []).length, 7);
    assert.equal((elemanlar.get('marketTabloAlan').innerHTML.match(/<tr data-market-gun=/g) || []).length, 7);
});

test('only one period and one combined create/load action is exposed', () => {
    assert.equal((page.match(/id="[^"]*TakvimOlusturBtn"/g) || []).length, 1);
    assert.equal((page.match(/id="[^"]*TakvimYukleBtn"/g) || []).length, 1);
    assert.match(page, /id="ortakTakvimOlusturBtn"/);
    assert.match(page, /id="ortakTakvimYukleBtn"/);
    assert.doesNotMatch(page, /id="marketTakvimOlusturBtn"|id="takvimOlusturBtn"/);
});

test('print scale is reduced only when both schedules exceed the one-page row target', () => {
    const normal = uygulama(700, 1076);
    vm.runInContext('yazdirmaOlceginiAyarla()', normal.context);
    assert.equal(normal.olcek(), '1.000');

    const dense = uygulama(1600, 1000);
    vm.runInContext('yazdirmaOlceginiAyarla()', dense.context);
    assert.equal(dense.olcek(), '0.453');
});
