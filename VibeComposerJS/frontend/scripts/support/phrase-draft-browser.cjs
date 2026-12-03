const fs = require('node:fs');

const midiBundle = fs.readFileSync(require.resolve('@tonejs/midi/build/Midi.js'), 'utf8');

function withPhraseDraftReader(html) {
  return html.replace('</head>', () => `<script>${midiBundle}</script><script>
    function selectedNoteCount() {
      const count = document.querySelector('#part-inspector .selected-note-count');
      return count ? Number.parseInt(count.textContent, 10) : 0;
    }

    async function readPhraseDraft() {
      const button = [...document.querySelectorAll('.score-display-header button')]
        .find(button => button.textContent.trim() === 'Export Phrase');
      if (!button || button.disabled) return [];
      let download;
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { download = fetch(this.href).then(response => response.arrayBuffer()); };
      try { button.click(); } finally { HTMLAnchorElement.prototype.click = click; }
      if (!download) throw Error('Export Phrase did not produce a MIDI download');
      const midi = new Midi(await download);
      return midi.tracks.flatMap(track => track.notes.map(note => ({
        midi: note.midi, velocity: Math.round(note.velocity * 127),
        startBeat: note.ticks / midi.header.ppq, durationBeats: note.durationTicks / midi.header.ppq,
      })));
    }

    async function waitForPhraseNote(predicate) {
      for (let attempt = 0; attempt < 160; attempt++) {
        const note = (await readPhraseDraft()).find(predicate);
        if (note) return note;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw Error('Timed out waiting for a note in the phrase draft matching ' + predicate);
    }

    function phraseNotePoint(beat, midi) {
      const section = document.querySelector('.score-ruler-section');
      const bounds = section.getBoundingClientRect();
      const lastSlot = [...section.querySelectorAll('.score-chord-slot')].at(-1);
      const pixelsPerBeat = bounds.width / Number(lastSlot.dataset.endBeat);
      const key = document.querySelector('.pitch-key:not(.drum-label)[data-midi="' + midi + '"]').getBoundingClientRect();
      return { x: bounds.left + beat * pixelsPerBeat, y: key.top + key.height / 2 };
    }

    function dragPhraseNote(from, to, modifiers = {}) {
      const canvas = document.querySelector('vc-score-canvas canvas');
      for (const [type, point, buttons] of [['pointerdown', from, 1], ['pointermove', to, 1], ['pointerup', to, 0]]) {
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1,
          clientX: point.x, clientY: point.y, button: 0, buttons, ...modifiers }));
      }
    }
  </script></head>`);
}

module.exports = { withPhraseDraftReader };
