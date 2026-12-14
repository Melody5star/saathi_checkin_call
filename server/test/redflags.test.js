import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heartWarningSigns } from '../src/redflags.js';

const keys = (t) => heartWarningSigns(t).map((s) => s.key);

test('every heart attack warning sign is caught, in English and Hindi', () => {
  const cases = {
    chest: ['My chest feels tight', 'there is pressure in my chest', 'my chest is heavy', 'chest pain since morning', 'seene mein dard ho raha hai', 'सीने में भारीपन है', 'छाती में दर्द'],
    spreading: ['the pain is going down my left arm', 'my jaw hurts', 'it is spreading to my back', 'pain moving to my stomach', 'baanh mein dard hai', 'गर्दन में दर्द'],
    breath: ["I can't catch my breath", 'I am short of breath', 'it is hard to breathe', 'saans nahi aa rahi', 'साँस फूल रही है'],
    cold_sweat: ['I broke out in a cold sweat', 'thanda paseena aa raha hai'],
    nausea: ['I feel nauseous', 'I feel like throwing up', 'ji machal raha hai', 'उल्टी जैसा लग रहा है'],
    dizzy: ['I feel dizzy', 'I am light-headed', 'chakkar aa raha hai', 'चक्कर आ रहे हैं'],
    tired: ['I am very tired today', 'suddenly weak', 'bahut kamzori lag rahi hai'],
  };
  for (const [key, lines] of Object.entries(cases)) {
    for (const line of lines) assert.ok(keys(line).includes(key), `${key}: "${line}" → ${keys(line)}`);
  }
});

test('denials and everyday remarks are not flagged', () => {
  for (const line of ['No chest pain today', "I don't have any chest pain", 'seene mein dard nahi hai', 'I am tired', 'I slept well and took my tablets', 'my old back pain', 'Yes, I had breakfast']) {
    assert.deepEqual(keys(line), [], line);
  }
});
