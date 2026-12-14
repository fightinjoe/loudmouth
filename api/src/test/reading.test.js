'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { ukrainianRomanization } = require('../reading');

describe('ukrainianRomanization (Cabinet of Ministers of Ukraine 2010)', () => {
  test('transliterates representative phrases and words', () => {
    const cases = [
      ['Чорний чай, будь ласка.', 'Chornyi chai, bud laska.'],
      ['Київ', 'Kyiv'],
      ['Їжа', 'Yizha'],
      ['Згода', 'Zghoda'],
      ['розгін', 'rozghin'],
      ["м'ясо", 'miaso'],
      ['м’ясо', 'miaso'],
      ['мʼясо', 'miaso'],
      ['Європа', 'Yevropa'],
      ['Києві', 'Kyievi'],
      ['Йогурт', 'Yohurt'],
      ['Юрій', 'Yurii'],
      ['люблю', 'liubliu'],
      ['Яблуко', 'Yabluko'],
      ['дякую', 'diakuiu'],
      ['Я хочу каву.', 'Ya khochu kavu.'],
      ['Нью-Йорк', 'Niu-York'],
      ['ґудзик', 'gudzyk'],
      ['Ґанок', 'Ganok'],
      ['сіль', 'sil'],
      ['Ціна: 50 грн!', 'Tsina: 50 hrn!'],
      ['під’їзд', 'pidizd'],
      ['об’єкт', 'obiekt'],
    ];
    for (const [input, expected] of cases) {
      assert.equal(ukrainianRomanization(input), expected, `${input} -> ${expected}`);
    }
  });

  test('handles uppercase digraphs and mixed case cleanly', () => {
    assert.equal(ukrainianRomanization('Що'), 'Shcho');
    assert.equal(ukrainianRomanization('ЩО'), 'SHCHO');
    assert.equal(ukrainianRomanization('ЗГОДА'), 'ZGHODA');
    assert.equal(ukrainianRomanization('ЧОРНИЙ ЧАЙ'), 'CHORNYI CHAI');
    assert.equal(ukrainianRomanization('ЇЖА'), 'YIZHA');
    assert.equal(ukrainianRomanization('М’ЯСО'), 'MIASO');
    assert.equal(ukrainianRomanization('США'), 'SSHA');
    assert.equal(ukrainianRomanization('КИЇВ'), 'KYIV');
  });

  test('returns undefined for non-Cyrillic, empty, non-string, or non-Ukrainian Cyrillic input', () => {
    for (const input of ['', '   ', 'hello', '123', null, undefined, 'ы', 'э']) {
      assert.equal(ukrainianRomanization(input), undefined, `expected undefined for ${JSON.stringify(input)}`);
    }
  });
});
