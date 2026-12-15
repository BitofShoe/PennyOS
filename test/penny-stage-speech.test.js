const test = require('node:test');
const assert = require('node:assert/strict');

test('stage head timing treats short voiced islands as one continuous phrase', async () => {
  const { speechPhrases, speechHeadPose } = await import('../public/stage/penny-stage-speech.mjs');
  const phrases = speechPhrases({ voicedRegions: [
    { startMs: 100, endMs: 272 }, { startMs: 330, endMs: 735 }, { startMs: 1320, endMs: 1880 },
  ] });
  assert.deepEqual(phrases, [{ startMs: 100, endMs: 735 }, { startMs: 1320, endMs: 1880 }]);
  assert.ok(speechHeadPose(300, phrases).some(Boolean), 'phoneme rests retain the phrase pose');
  assert.ok(speechHeadPose(1100, phrases).every(value => value === 0), 'silence settles to the mixer pose');
  let last = speechHeadPose(0, phrases);
  for (let t = 2; t <= 2220; t += 2) {
    const pose = speechHeadPose(t, phrases);
    assert.ok(Math.max(...pose.map((value, axis) => Math.abs(value - last[axis]))) < .001);
    last = pose;
  }
});
