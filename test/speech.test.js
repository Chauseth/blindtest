// Dictée : un faux moteur de reconnaissance remplace celui du navigateur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Dictation, micStatus, speechError, speechSupported } from '../public/js/speech.js';

function fake({ onStart } = {}) {
  const made = [];
  class SpeechRecognition {
    constructor() { made.push(this); this.calls = []; }
    start() { this.calls.push('start'); onStart?.(this); }
    stop() { this.calls.push('stop'); }
    abort() { this.calls.push('abort'); }
    say(text, isFinal = false, confidence = 0.9) { this.onresult({ results: [Object.assign([{ transcript: text, confidence }], { isFinal })] }); }
  }
  const log = { states: [], texts: [], errors: [] };
  const dictation = new Dictation({ onState: (s) => log.states.push(s), onText: (t) => log.texts.push(t), onError: (e) => log.errors.push(e) }, { SpeechRecognition }, 30);
  return { made, log, dictation };
}

test('dictée complète : langue, états et transcription au fil de l’eau', () => {
  const { made, log, dictation } = fake();
  assert.ok(dictation.start('en-US'));
  const [rec] = made;
  assert.equal(rec.lang, 'en-US');
  rec.onstart(); rec.say('bohemian'); rec.onspeechend(); rec.say('Bohemian  Rhapsody', true); rec.onend();
  assert.deepEqual(log.texts, ['bohemian', 'Bohemian Rhapsody']);
  assert.deepEqual([log.states[0], log.states[1], log.states.at(-1)], ['starting', 'listening', 'idle']);
  assert.deepEqual(log.errors, []);
  dictation.start();
  assert.equal(made[1].lang, 'fr-FR', 'on peut recommencer, en français par défaut');
  dictation.cancel();
});

test('annulation : le micro est coupé et les résultats tardifs sont ignorés', () => {
  const { made, log, dictation } = fake();
  dictation.start();
  const [rec] = made;
  rec.onstart(); rec.say('queen');
  dictation.cancel();
  assert.ok(rec.calls.includes('abort'));
  rec.say('trop tard', true); rec.onerror({ error: 'aborted' }); rec.onend();
  assert.deepEqual(log.texts, ['queen']);
  assert.deepEqual(log.errors, []);
  assert.equal(log.states.at(-1), 'idle');
});

test('refus, absence de micro, silence et bruit : un message, et la main est rendue', () => {
  for (const [error, expected] of [['not-allowed', 'not-allowed'], ['service-not-allowed', 'not-allowed'], ['audio-capture', 'audio-capture'], ['network', 'network'], ['no-speech', 'no-speech']]) {
    const { made, log, dictation } = fake();
    dictation.start();
    made[0].onerror({ error }); made[0].onend();
    assert.deepEqual(log.errors, [expected]);
    assert.equal(log.states.at(-1), 'idle');
    assert.ok(speechError(expected).length > 10);
  }
  const silent = fake();
  silent.dictation.start(); silent.made[0].onstart(); silent.made[0].onend();
  assert.deepEqual(silent.log.errors, ['no-speech']);
  const noisy = fake();
  noisy.dictation.start(); noisy.made[0].onstart(); noisy.made[0].say('kouine', true, 0.2); noisy.made[0].onend();
  assert.deepEqual([noisy.log.texts, noisy.log.errors], [['kouine'], ['unsure']]);
});

test('un navigateur qui ne répond jamais ne bloque pas le joueur', async () => {
  const { log, dictation, made } = fake();
  dictation.start();
  await new Promise((ok) => setTimeout(ok, 60));
  assert.deepEqual([log.states.at(-1), log.errors], ['idle', ['network']]);
  assert.ok(made[0].calls.includes('abort'));
  const broken = fake({ onStart: () => { throw Error('déjà démarré'); } });
  assert.equal(broken.dictation.start(), false);
  assert.deepEqual([broken.log.states.at(-1), broken.log.errors], ['idle', ['failed']]);
});

test('état du micro dans le salon', async () => {
  const scope = (state, kinds = ['audioinput']) => ({
    webkitSpeechRecognition: class {},
    navigator: {
      permissions: { query: async () => { if (!state) throw TypeError('inconnu'); return { state }; } },
      mediaDevices: { enumerateDevices: async () => kinds.map((kind) => ({ kind })) },
    },
  });
  assert.equal(speechSupported({}), false);
  assert.equal(await micStatus({}), 'unsupported');
  assert.equal(await micStatus(scope('granted')), 'ready');
  assert.equal(await micStatus(scope('granted', [])), 'none');
  assert.equal(await micStatus(scope('prompt')), 'ask');
  assert.equal(await micStatus(scope('denied')), 'denied');
  assert.equal(await micStatus(scope(null)), 'ask');
});
