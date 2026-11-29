const { loadMusic } = require('../music-loader.cjs');

function multiSectionProject() {
  const { copyDefaultProject, DEFAULT_TRACKS } = loadMusic('../project/project-defaults.ts');
  const { FACTORY_PROJECT_SETTINGS } = loadMusic('../project/project-settings.ts');
  const { DEFAULT_SECTION_TYPE_CHANCES } = loadMusic('../project/section-type-chances.ts');
  const { generateContextualPresence } = loadMusic('arrangement-intent.ts');
  const tracks = structuredClone(DEFAULT_TRACKS);
  const arrangement = ['INTRO', 'VERSE1', 'CHORUS1', 'VERSE2', 'CHORUS2', 'OUTRO'].map((type, index) => ({
    id: 'section-' + (index + 1), type, measures: index === 0 || index === 5 ? 2 : 4,
  }));
  const presence = generateContextualPresence(tracks, arrangement, DEFAULT_SECTION_TYPE_CHANCES, () => 0.5);
  arrangement.forEach((section, index) => { section.trackPresence = presence[index]; });
  return { ...copyDefaultProject(FACTORY_PROJECT_SETTINGS), seed: '42', drumSlots: { 36: 37 }, arrangement, tracks };
}

function withMultiSectionProject(html) {
  const project = JSON.stringify(JSON.stringify(multiSectionProject()));
  return html.replace('</head>', `<script>
    if (!sessionStorage.getItem('vibecomposer.project.v12')) sessionStorage.setItem('vibecomposer.project.v12', ${project});
  </script></head>`);
}

module.exports = { multiSectionProject, withMultiSectionProject };
