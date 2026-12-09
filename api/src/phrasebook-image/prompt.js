'use strict';

// The stamp-sheet image prompt (version v2 in api/evals/scripts/eval-stamp-sheet.js), built from the eight
// stamps /context planned. The cutter in ./stamps.js relies on its layout and inks: two rows of four
// separate prints, black base ink and pure red accent ink, on white paper.

function stampLine(stamp, index) {
  return `${index + 1}. ${stamp.size}: ${stamp.subject}${stamp.accent ? ` (ACCENT: ${stamp.accent})` : ''}`;
}

function stampRows(stamps) {
  return [
    'Top row, left to right:',
    ...stamps.slice(0, 4).map(stampLine),
    '',
    'Bottom row, left to right:',
    ...stamps.slice(4).map((stamp, index) => stampLine(stamp, index + 4)),
  ];
}

// Bolder shapes that survive printing at thumbnail size, a small accent, and clean paper between prints.
function buildStampSheetPrompt(stamps) {
  return [
    'A sheet of eight hand-carved rubber-stamp prints on plain, pure white paper, arranged in two rows of four.',
    'Leave wide, completely clean white gaps between neighbouring prints and between the two rows: no ink, specks, smudges or marks anywhere outside the prints. No print touches or overlaps another print or the edge of the image.',
    '',
    ...stampRows(stamps),
    '',
    'Style: simple, bold rubber stamps, like a hand-carved stamp set, designed to stay recognisable when printed only 1.5 cm tall. Each print is a chunky silhouette made of large solid ink areas, with only a few large details carved out as thick white lines. No fine lines, fur, feathers, hair, hatching, cross-hatching or tiny dots. A slightly uneven, speckled ink texture appears inside the prints only. Each print shows only its subject, upright, with no scenery around it.',
    'Every print was carved with the same tool, so carved lines have the same thickness in every print regardless of its size. Large prints are about twice as tall as small prints; medium prints fall between.',
    '',
    'Inks: exactly two flat inks, black and red. Print everything in pure black ink, except the part named after ACCENT, which is printed in pure red ink (#FF0000) instead of black. The accent is a small part of its print, no more than about a quarter of it, and sits against black parts of the same print; the rest of that print is black. Prints without an ACCENT contain no red at all.',
    'No other colours, no grey tones, no shading, gradients or shadows, no outlines or borders around the prints, no text or labels, no frames, no paper texture and no marks on the background.',
  ].join('\n');
}

module.exports = { buildStampSheetPrompt, stampRows };
