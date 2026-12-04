import assert from "node:assert/strict";
import test from "node:test";
import { createSpeechController, speechLocaleForLanguage } from "./useVoiceAssistance.js";

class MockUtterance {
  constructor(text) {
    this.text = text;
  }
}

function createSynthesis(voices = []) {
  return {
    cancelled: 0,
    utterances: [],
    getVoices: () => voices,
    cancel() {
      this.cancelled += 1;
    },
    speak(utterance) {
      this.utterances.push(utterance);
    },
  };
}

test("maps kiosk languages to browser speech locales", () => {
  assert.equal(speechLocaleForLanguage("ES"), "es-ES");
  assert.equal(speechLocaleForLanguage("JA"), "ja-JP");
  assert.equal(speechLocaleForLanguage("unknown"), "en-US");
});

test("speaks with the selected locale, natural rate, and matching browser voice", () => {
  const voice = { lang: "es-ES" };
  const synthesis = createSynthesis([voice]);
  const speech = createSpeechController(synthesis, MockUtterance);

  assert.equal(speech.speak("Hola", "es-ES"), true);
  assert.equal(synthesis.utterances.length, 1);
  assert.equal(synthesis.utterances[0].lang, "es-ES");
  assert.equal(synthesis.utterances[0].rate, 0.95);
  assert.equal(synthesis.utterances[0].voice, voice);
});

test("cancels previous speech and suppresses rapid duplicate announcements", () => {
  let time = 1000;
  const synthesis = createSynthesis();
  const speech = createSpeechController(synthesis, MockUtterance, () => time);

  assert.equal(speech.speak("First", "en-US"), true);
  assert.equal(speech.speak("First", "en-US"), false);
  assert.equal(synthesis.utterances.length, 1);

  time += 400;
  assert.equal(speech.speak("Second", "en-US"), true);
  assert.equal(synthesis.cancelled, 2);
  assert.equal(synthesis.utterances.length, 2);
});

test("cancel stops speech and allows the same announcement to be spoken again", () => {
  const synthesis = createSynthesis();
  const speech = createSpeechController(synthesis, MockUtterance);

  speech.speak("Again", "en-US");
  speech.cancel();
  assert.equal(synthesis.cancelled, 2);
  assert.equal(speech.speak("Again", "en-US"), true);
  assert.equal(synthesis.utterances.length, 2);
});
