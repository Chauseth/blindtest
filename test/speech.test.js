// Dictée : un faux moteur de reconnaissance remplace celui du navigateur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Dictation, Mic, installModel, micStatus, modelState, runsLocally, speechError, speechSupported } from '../public/js/speech.js';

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
  for (const [error, expected] of [['not-allowed', 'not-allowed'], ['service-not-allowed', 'service-not-allowed'], ['audio-capture', 'audio-capture'], ['network', 'network'], ['no-speech', 'no-speech']]) {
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

/** Ordinateur avec deux micros : chaque ouverture compte comme une fenêtre d'autorisation. */
function desktop({ refuse, userAgent = 'Firefox/160.0' } = {}) {
  const asked = [];
  const started = [];
  const recs = [];
  const texts = [];
  const states = [];
  const saved = { value: null };
  class SpeechRecognition {
    static async available() { return 'available'; }
    start(track) { started.push([track, track?.enabled]); recs.push(this); }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; }
  }
  const scope = { SpeechRecognition, navigator: { userAgent, mediaDevices: {
    getUserMedia: async ({ audio }) => {
      const id = audio.deviceId?.exact;
      asked.push(id);
      if (refuse || id === 'disparu') throw Object.assign(Error('non'), { name: refuse || 'OverconstrainedError' });
      const track = { readyState: 'live', enabled: true, getSettings: () => ({ deviceId: id || 'defaut' }), stop() { this.readyState = 'ended'; } };
      return { getAudioTracks: () => [track] };
    },
    enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'defaut', label: 'Webcam' }, { kind: 'audioinput', deviceId: 'wave', label: 'Elgato Wave' }, { kind: 'audiooutput', deviceId: 'x' }],
  } } };
  const mic = new Mic(scope, { get: () => saved.value, set: (id) => { saved.value = id; } });
  const errors = [];
  const dictate = () => new Dictation({ onError: (e) => errors.push(e), onText: (t) => texts.push(t), onState: (s) => states.push(s) }, scope, 1000, mic);
  return { scope, mic, asked, started, recs, texts, states, saved, errors, dictate };
}
const settle = () => new Promise((ok) => setTimeout(ok, 5));

test('une seule autorisation pour toute la partie, micro coupé entre deux réponses', async () => {
  const { mic, asked, started, dictate } = desktop();
  for (let i = 0; i < 3; i++) {
    const dictation = dictate();
    dictation.start();
    await settle();
    assert.equal(started.length, i + 1);
    assert.deepEqual(started[i], [mic.track, true]);
    dictation.cancel();
    assert.equal(mic.track.enabled, false);
    assert.ok(mic.live);
  }
  assert.equal(asked.length, 1);
  mic.close();
  assert.equal(mic.live, false);
});

test('le micro choisi est utilisé, retenu, et remplacé s’il a disparu', async () => {
  const { mic, asked, started, saved, dictate } = desktop();
  await mic.open();
  assert.deepEqual(mic.devices.map((d) => d.name), ['Webcam', 'Elgato Wave']);
  const old = mic.track;
  await mic.open('wave');
  assert.deepEqual([old.readyState, mic.device, saved.value], ['ended', 'wave', 'wave']);
  const dictation = dictate();
  dictation.start();
  assert.equal(started[0][0].getSettings().deviceId, 'wave');
  dictation.cancel();
  mic.close();
  await mic.open();
  assert.equal(asked.at(-1), 'wave', 'retrouvé à la partie suivante');
  mic.close();
  saved.value = 'disparu';
  await mic.open();
  assert.equal(mic.device, 'defaut');
});

test('autorisation accordée trop tard ou refusée : rien ne s’écoute, la main est rendue', async () => {
  const late = desktop();
  const dictation = late.dictate();
  dictation.start();
  dictation.cancel();
  await settle();
  assert.equal(late.started.length, 0);
  assert.deepEqual([late.mic.live, late.mic.track.enabled], [true, false], 'prêt pour la prochaine fois');
  const left = desktop();
  const opening = left.mic.open();
  left.mic.close();
  await assert.rejects(opening);
  assert.equal(left.mic.live, false, 'page quittée : micro refermé');
  for (const [refuse, code] of [['NotAllowedError', 'not-allowed'], ['NotFoundError', 'audio-capture']]) {
    const no = desktop({ refuse });
    no.dictate().start();
    await settle();
    assert.deepEqual(no.errors, [code]);
  }
});

test('téléphone : le navigateur garde la main sur son micro', async () => {
  const { mic, asked, started, dictate } = desktop({ userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/143 Mobile' });
  assert.equal(mic.shared, false);
  const dictation = dictate();
  dictation.start();
  assert.deepEqual([asked.length, started], [0, [[undefined, undefined]]]);
  dictation.cancel();
});

test('module chargé à l’avance, micro coupé : l’écoute commence à l’appui', async () => {
  const { mic, started, recs, states, texts, errors, dictate } = desktop();
  const dictation = dictate();
  dictation.prepare();
  assert.equal(started.length, 0, 'pas de demande de micro sans action du joueur');
  await mic.open();
  dictation.prepare();
  assert.deepEqual([started[0][1], states], [false, []]);
  recs[0].onstart();
  dictation.start();
  assert.deepEqual([started.length, mic.track.enabled, states.at(-1)], [1, true, 'listening']);
  dictation.finish();
  assert.deepEqual([recs[0].stopped, states.at(-1)], [true, 'transcribing']);
  recs[0].onresult({ results: [Object.assign([{ transcript: 'Vaiana', confidence: 0.9 }], { isFinal: true })] });
  recs[0].onend();
  assert.deepEqual([texts, errors, states.at(-1), mic.track.enabled], [['Vaiana'], [], 'idle', false]);
  // Un chargement raté ou une autre langue ne gênent pas la dictée suivante.
  dictation.prepare();
  recs[1].onerror({ error: 'service-not-allowed' }); recs[1].onend();
  assert.deepEqual(errors, []);
  dictation.prepare();
  dictation.start('en-US');
  assert.deepEqual([recs[2].aborted, recs[3].lang, mic.track.enabled], [true, 'en-US', true]);
  dictation.cancel();
});

test('parler ou arrêter avant que le module soit prêt ne perd pas la réponse', async () => {
  const { mic, recs, states, errors, dictate } = desktop();
  await mic.open();
  const dictation = dictate();
  dictation.start();
  dictation.finish();
  assert.deepEqual([recs[0].stopped, states.at(-1)], [undefined, 'starting']);
  recs[0].onstart();
  assert.equal(states.at(-1), 'listening');
  recs[0].onsoundstart();
  dictation.finish();
  assert.ok(recs[0].stopped);
  recs[0].onend();
  assert.deepEqual(errors, ['nomatch'], 'voix entendue mais aucun mot reconnu');
  assert.notEqual(speechError('nomatch'), speechError('no-speech'));
});

test('module de dictée à télécharger avant la partie', async () => {
  const scope = (remote, local) => ({ SpeechRecognition: class { static async available({ processLocally }) { return processLocally ? local : remote; } static async install() { throw Error('refusé'); } } });
  assert.equal(await modelState('fr-FR', scope('unavailable', 'downloadable')), 'download');
  assert.equal(await modelState('fr-FR', scope('unavailable', 'available')), 'ok');
  assert.equal(await modelState('fr-FR', scope('available', 'downloadable')), 'ok', 'Chrome dicte sans module');
  assert.equal(await modelState('fr-FR', scope('unavailable', 'unavailable')), 'unavailable');
  assert.equal(await modelState('fr-FR', { webkitSpeechRecognition: class {} }), 'ok');
  assert.equal(await runsLocally('fr-FR', scope('unavailable', 'available')), true);
  assert.equal(await runsLocally('fr-FR', scope('unavailable', 'downloadable')), false);
  assert.equal(await runsLocally('fr-FR', scope('available', 'available')), false);
  assert.equal(await runsLocally('fr-FR', { webkitSpeechRecognition: class {} }), false);
  assert.equal(await installModel('fr-FR', scope()), false);
});
