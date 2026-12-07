const SENTENCE_CLASSES = ['migaku-sentence-group', 'migaku-sentence', 'notranslate'];
const TOKEN_CLASS = 'migaku-token';

function addClasses(element, names) {
  for (const name of names) if (name) element.classList.add(name);
}

function setIfPresent(element, name, value) {
  if (value !== undefined && value !== null && String(value).length) {
    element.setAttribute(name, String(value));
  }
}

function termsOf(tokenData) {
  return Array.isArray(tokenData?.terms) ? tokenData.terms : [];
}

function renderToken(document, enhanced, lang) {
  const data = enhanced?.tokenData;
  const surface = typeof data?.surface === 'string' ? data.surface : '';
  if (!surface) return null;

  const token = document.createElement('span');
  token.classList.add(TOKEN_CLASS);

  const terms = termsOf(data);
  const firstTerm = terms[0] || {};
  const language = String(lang || '').toLowerCase().replace('_', '-');
  const languageBase = language.split('-')[0];
  // Only Migaku readings for Chinese and Japanese belong above the displayed
  // subtitle. Some other language packs also return phonetic metadata, but it
  // is IPA/reading noise for this integration and must not be rendered.
  const supportsMigakuReading = ['zh', 'cmn', 'yue', 'ja'].includes(languageBase);
  const term = terms.map((item) => item?.term || '').filter(Boolean).join(',');
  const reading = terms.map((item) => item?.reading || '').filter(Boolean).join(',');
  const gender = terms.map((item) => item?.gender || '').find(Boolean);
  const partsOfSpeech = terms.map((item) => item?.pos || '').filter(Boolean).join(',');
  setIfPresent(token, 'data-mgk-term', term);
  setIfPresent(token, 'data-mgk-gender', gender);
  if (supportsMigakuReading) setIfPresent(token, 'data-mgk-term-reading', reading);
  setIfPresent(token, 'data-mgk-part-of-speech', partsOfSpeech);
  if (supportsMigakuReading) setIfPresent(token, 'data-mgk-surface-reading', firstTerm.surfaceReading);

  const wordInfo = enhanced?.wordInfo;
  setIfPresent(token, 'data-mgk-known-status', wordInfo?.knownStatus);
  setIfPresent(token, 'data-mgk-secondary', wordInfo?.secondary);
  if (wordInfo?.tracked === true) token.setAttribute('data-mgk-tracking', 'true');
  if (wordInfo?.hasCard === true) token.classList.add('-mgk-has-card');

  if (typeof enhanced?.frequency === 'number' && Number.isFinite(enhanced.frequency)) {
    token.setAttribute('data-mgk-freq', String(enhanced.frequency));
  }
  // Migaku itself marks recommended tokens only when both inputs are present.
  if (enhanced?.force?.recommended === true && typeof enhanced.frequency === 'number') {
    token.classList.add('-mgk-recommended');
  }
  if (data.forceReading === true) token.classList.add('-mgk-force-show-reading');
  if (data.unrecognized === true) token.classList.add('-mgk-blacklisted');
  const pitchValue = Array.isArray(firstTerm.pitches) ? firstTerm.pitches[0] : firstTerm.pitches;
  if (language.startsWith('ja') && typeof pitchValue === 'string' && pitchValue) {
    setIfPresent(token, 'data-mgk-pitch', pitchValue.replace(/[0-9]/g, ''));
  }

  const isMandarin = languageBase === 'zh' || languageBase === 'cmn';
  const isCantonese = languageBase === 'yue';
  const ruby = document.createElement('ruby');
  addClasses(ruby, ['migaku-ruby', isMandarin || isCantonese ? '-mgk-cn-ruby' : '']);
  const readingText = supportsMigakuReading ? (firstTerm.surfaceReading || firstTerm.reading || '') : '';
  if (readingText) {
    const readingContainer = document.createElement('span');
    addClasses(readingContainer, ['migaku-reading', '-mgk-fragment', isMandarin || isCantonese ? '-mgk-cn-fragment' : '']);
    const rpOpen = document.createElement('rp');
    rpOpen.textContent = '(';
    const rt = document.createElement('rt');
    rt.textContent = readingText;
    const rpClose = document.createElement('rp');
    rpClose.textContent = ')';
    readingContainer.append(rpOpen, rt, rpClose);
    ruby.append(readingContainer);
  } else {
    token.classList.add('-mgk-no-readings');
  }
  const content = document.createElement('span');
  content.classList.add('migaku-fragment', '-mgk-content');
  const surfaceContainer = document.createElement('span');
  addClasses(surfaceContainer, ['migaku-surface', isMandarin || isCantonese ? '-mgk-cn-fragment' : '']);
  const numberedReading = String(firstTerm.reading || '').trim().split(/\s+/).filter(Boolean);
  const characters = [...surface];
  const toneAttribute = isMandarin ? 'data-mgk-mandarin-tone' : isCantonese ? 'data-mgk-cantonese-tone' : '';
  const toneLimit = isCantonese ? 6 : 5;
  const toneNumbers = toneAttribute && numberedReading.length === characters.length
    ? numberedReading.map((syllable) => new RegExp(`[1-${toneLimit}]$`).test(syllable) ? syllable.slice(-1) : '') : [];
  if (toneNumbers.length && toneNumbers.every(Boolean)) {
    characters.forEach((character, index) => {
      const char = document.createElement('span');
      char.setAttribute(toneAttribute, toneNumbers[index]);
      char.textContent = character;
      surfaceContainer.append(char);
    });
  } else surfaceContainer.textContent = surface;
  content.append(surfaceContainer);
  const spacer = document.createElement('span');
  spacer.classList.add('migaku-spacer');
  spacer.setAttribute('aria-hidden', 'true');
  spacer.textContent = '\u200b';
  content.append(spacer);
  ruby.append(content);
  token.append(ruby);
  return token;
}

/**
 * Render Migaku Core enhanced tokens as native-shaped Migaku DOM.
 * This preserves only metadata supplied by Migaku. It does not tokenize,
 * classify, choose a target, or derive tone/recommendation/status values.
 */
export function renderMigakuEnhancedTokens(enhancedTokens, { document = globalThis.document, lang = '' } = {}) {
  if (!document?.createElement) throw new TypeError('A DOM document is required.');
  const sentence = document.createElement('span');
  addClasses(sentence, SENTENCE_CLASSES);
  for (const enhanced of Array.isArray(enhancedTokens) ? enhancedTokens : []) {
    const token = renderToken(document, enhanced, lang);
    if (token) sentence.append(token);
  }
  return sentence;
}

