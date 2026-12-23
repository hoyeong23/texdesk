// What the usual messages of TeX mean and what to do about them.

import { t } from './i18n.js';

// The first pattern that fits a message wins. Each key has its text in i18n.js.
const HELP = [
  [/^Undefined control sequence/, 'helpUndefined'],
  [/^Missing \$ inserted/, 'helpMissingDollar'],
  [/^(Missing [{}] inserted|Extra \}, or forgotten|Too many \}'s|Paragraph ended before|File ended while scanning|Runaway argument)/, 'helpBraces'],
  [/^\\begin\{.*\} on input line .* ended by|^\\begin\{.*\}.*ended by \\end/, 'helpEnvMismatch'],
  [/^Environment .* undefined/, 'helpEnvUndefined'],
  [/^File `.*\.(sty|cls)' not found/, 'helpPackage'],
  [/^(Package (pdftex|xetex|luatex)\.def Error: )?File `.*' not found/, 'helpFile'],
  [/^(Misplaced alignment tab|Extra alignment tab)/, 'helpAlignment'],
  [/^(Misplaced \\noalign|Misplaced \\omit)/, 'helpNoalign'],
  [/^Double (superscript|subscript)/, 'helpDouble'],
  [/^You can't use `macro parameter character #'/, 'helpHash'],
  [/^Missing number|^Illegal unit of measure/, 'helpNumber'],
  [/^Missing \\begin\{document\}/, 'helpBeginDocument'],
  [/^Something's wrong--perhaps a missing \\item/, 'helpItem'],
  [/^There's no line here to end/, 'helpNoLine'],
  [/^Command .* already defined/, 'helpAlready'],
  [/^Option clash for package/, 'helpOptionClash'],
  [/^Unicode character|^Invalid UTF-8|inputenc Error/, 'helpUnicode'],
  [/^Too many unprocessed floats/, 'helpFloats'],
  [/^Display math should end with|^Bad math environment delimiter/, 'helpDisplay'],
  [/Citation .* undefined|^BibTeX: .*didn't find a database entry/, 'helpCitation'],
  [/Reference .* undefined/, 'helpReference'],
  [/multiply.defined/, 'helpMultiply'],
  [/^BibTeX: I couldn't open|^BibTeX: I found no/, 'helpBibtex'],
  [/^(Overfull|Underfull) \\hbox/, 'helpHbox'],
  [/^(Overfull|Underfull) \\vbox/, 'helpVbox'],
  [/Font shape .* undefined/, 'helpFontShape'],
  [/float specifier changed/, 'helpFloatSpec'],
];

/** A sentence or two about a message, or null when there is nothing useful to add. */
export function explain(message) {
  const found = HELP.find(([pattern]) => pattern.test(message) || pattern.test(message.replace(/^\S+: /, '')));
  return found ? t(found[1]) : null;
}
