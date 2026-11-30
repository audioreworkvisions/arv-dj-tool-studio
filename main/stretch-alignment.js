// Locate isolated attacks in both streams. A single translation corrects
// algorithm latency without modulating pitch or changing the loop duration.
function landmarks(channel, hop) {
  const blocks = new Float32Array(Math.ceil(channel.length / hop));
  let peak = 0;
  for (let k = 0; k < blocks.length; k++) {
    const end = Math.min(channel.length, (k + 1) * hop);
    for (let j = k * hop; j < end; j++) blocks[k] = Math.max(blocks[k], Math.abs(channel[j]));
    peak = Math.max(peak, blocks[k]);
  }
  const events = [];
  let quiet = 0,
    armed = false;
  for (let k = 0; k < blocks.length; k++) {
    if (blocks[k] < peak * 0.065) {
      if (++quiet >= 6) armed = true;
    } else {
      quiet = 0;
      if (armed && blocks[k] > peak * 0.18) {
        events.push(k);
        armed = false;
      }
    }
  }
  return events;
}
function trimOffset(original, rendered, rate, ratio, margin) {
  const hop = Math.max(4, Math.round(rate * 0.001));
  const source = landmarks(original, hop),
    target = landmarks(rendered, hop);
  const errors = [];
  let index = 0;
  for (const event of source) {
    const expected = margin / hop + event / ratio;
    while (
      index + 1 < target.length &&
      Math.abs(target[index + 1] - expected) < Math.abs(target[index] - expected)
    )
      index++;
    const error = target[index] - expected;
    if (Math.abs(error) * hop < margin) errors.push(error * hop);
  }
  if (errors.length < 3) return margin;
  errors.sort((a, b) => a - b);
  return margin + Math.round(errors[Math.floor(errors.length / 2)]);
}
module.exports = { trimOffset };
