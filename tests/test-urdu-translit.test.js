import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';

describe('Urdu to Hindi Devanagari Transliteration Test', () => {
  it('correctly transliterates both screenshot Urdu phrases to clean Hindi with zero Perso-Arabic unicode', () => {
    let html = fs.readFileSync('public/index.html', 'utf8').replace(/\r\n/g, '\n');
    const startIdx = html.indexOf('const ARABIC_URDU_SCRIPT_RE =');
    const endMarker = 'return str || "हाँ";\n    }';
    const endIdx = html.indexOf(endMarker, startIdx);
    assert(startIdx !== -1 && endIdx !== -1, 'Transliteration code block should exist in index.html');

    const code = html.substring(startIdx, endIdx + endMarker.length);
    const fn = new Function(`${code}\nreturn { ARABIC_URDU_SCRIPT_RE, transliterateUrduToHindiSync };`);
    const { ARABIC_URDU_SCRIPT_RE, transliterateUrduToHindiSync } = fn();

    // Screenshot 1: "اچھا یہ فری میں کام نہیں کر سکتا کیا؟"
    const input1 = "اچھا یہ فری میں کام نہیں کر سکتا کیا؟";
    const out1 = transliterateUrduToHindiSync(input1);
    console.log('[Test 1] Input:', input1);
    console.log('[Test 1] Output:', out1);
    assert.strictEqual(ARABIC_URDU_SCRIPT_RE.test(out1), false, 'Output 1 must contain 0 Urdu characters');
    assert.match(out1, /अच्छा यह फ्री में काम नहीं कर सकता क्या\?/);

    // Screenshot 2: "اچھا یہ کیوں نہیں چل रहा है ویسے؟"
    const input2 = "اچھا یہ کیوں نہیں چل रहा है ویسے؟";
    const out2 = transliterateUrduToHindiSync(input2);
    console.log('[Test 2] Input:', input2);
    console.log('[Test 2] Output:', out2);
    assert.strictEqual(ARABIC_URDU_SCRIPT_RE.test(out2), false, 'Output 2 must contain 0 Urdu characters');
    assert.match(out2, /अच्छा यह क्यों नहीं चल रहा है वैसे\?/);
  });
});
