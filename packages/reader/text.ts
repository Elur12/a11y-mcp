import type { Item } from "../chromium/ax.js";
import { sameItem } from "./items.js";
import { redact } from "./privacy.js";

type Result = { result: string; speech: string[]; move?: Item };
type Span = { index: number; segment: string };
const graphemes = new Intl.Segmenter("ru", { granularity: "grapheme" });
const words = new Intl.Segmenter("ru", { granularity: "word" });
const sentences = new Intl.Segmenter("ru", { granularity: "sentence" });
const plural = new Intl.PluralRules("ru");
// The simulated profile has a fixed spelling vocabulary across operating systems.
const spelling: Record<string, string> = {
  а: "Анна",
  б: "Борис",
  в: "Василий",
  г: "Григорий",
  д: "Дмитрий",
  е: "Елена",
  ё: "Ёлка",
  ж: "Женя",
  з: "Зинаида",
  и: "Иван",
  й: "И краткое",
  к: "Константин",
  л: "Леонид",
  м: "Михаил",
  н: "Николай",
  о: "Ольга",
  п: "Павел",
  р: "Роман",
  с: "Семён",
  т: "Татьяна",
  у: "Ульяна",
  ф: "Фёдор",
  х: "Харитон",
  ц: "Цапля",
  ч: "Человек",
  ш: "Шура",
  щ: "Щука",
  ъ: "твёрдый знак",
  ы: "Ы как в слове сыр",
  ь: "мягкий знак",
  э: "Эхо",
  ю: "Юрий",
  я: "Яков",
  a: "Alfa",
  b: "Bravo",
  c: "Charlie",
  d: "Delta",
  e: "Echo",
  f: "Foxtrot",
  g: "Golf",
  h: "Hotel",
  i: "India",
  j: "Juliett",
  k: "Kilo",
  l: "Lima",
  m: "Mike",
  n: "November",
  o: "Oscar",
  p: "Papa",
  q: "Quebec",
  r: "Romeo",
  s: "Sierra",
  t: "Tango",
  u: "Uniform",
  v: "Victor",
  w: "Whiskey",
  x: "X-ray",
  y: "Yankee",
  z: "Zulu",
};
const masked = (text: string) => text === "[скрыто]" || text === "[URL]";

function samePassage(left: Item | undefined, right: Item) {
  return sameItem(left, right) && left?.paragraph === right.paragraph;
}

// Inline links may separate parts of one sentence. Keep the originating AX item
// for each run so that moving by sentence also moves the reader cursor correctly.
function passage(unit: string, items: Item[], index: number) {
  let first = index;
  let last = index;
  const paragraph = items[index]?.paragraph;
  if (paragraph && (unit === "paragraph" || unit === "sentence")) {
    while (items[first - 1]?.paragraph === paragraph) first--;
    while (items[last + 1]?.paragraph === paragraph) last++;
  }

  let text = "";
  const parts: { item: Item; index: number }[] = [];
  for (const item of items.slice(first, last + 1)) {
    const name = redact(item.name);
    if (text && name && !/^[\s.,;:!?…)\]»]/u.test(name) && !/[\s([«]$/u.test(text)) text += " ";
    parts.push({ item, index: text.length });
    text += name;
  }
  return { first, last, text, parts };
}

function* spans(unit: string, text: string, item: Item): Generator<Span> {
  if (!text) return;
  if (unit === "paragraph") {
    yield { index: 0, segment: text };
  } else if (unit === "line") {
    if (item.lines && text === item.name && item.lines.join("") === text) {
      let index = 0;
      for (const line of item.lines) {
        if (line.trim()) yield { index, segment: line };
        index += line.length;
      }
    } else {
      for (const match of text.matchAll(/[^\r\n\u2028\u2029]+/gu)) {
        if (match[0].trim()) yield { index: match.index, segment: match[0] };
      }
    }
  } else if (unit === "sentence") {
    yield* sentences.segment(text);
  } else {
    // A redaction occupies one position even when embedded in a longer name.
    const segmenter = unit === "word" ? words : graphemes;
    let offset = 0;
    for (const part of text.split(/(\[скрыто\]|\[URL\])/u)) {
      if (masked(part)) {
        yield { index: offset, segment: part };
      } else {
        for (const span of segmenter.segment(part)) {
          if (unit === "word" && !span.isWordLike) continue;
          yield { index: offset + span.index, segment: span.segment };
        }
      }
      offset += part.length;
    }
  }
}

function choose(parts: Iterable<Span>, offset: number, step: number) {
  let previous: Span | undefined;
  for (const part of parts) {
    if (step > 0) {
      if (part.index > offset) return part;
    } else {
      if (part.index + part.segment.length > offset) return step < 0 ? previous : part;
      previous = part;
    }
  }
  return previous;
}

function speak(segment: string, direction: string) {
  if (masked(segment)) return segment;
  if (/^[\r\n\u2028\u2029]+$/u.test(segment)) return "новая строка";
  if (segment === "\t") return "табуляция";
  if (!segment.trim()) return "пробел";
  if (direction === "spell" || direction === "phonetic") {
    return Array.from(graphemes.segment(segment), ({ segment: letter }) =>
      direction === "spell" ? letter : (spelling[letter.normalize("NFC").toLowerCase()] ?? letter),
    ).join(", ");
  }
  return segment.trim();
}

export class TextReader {
  private position?: { item: Item; offset: number };

  reset() {
    this.position = undefined;
  }

  perform(command: string, items: Item[], cursor: Item): Result {
    const [, unit, direction] =
      /^text\.(word|character|line|sentence|paragraph|lines)\.(current|next|previous|spell|first|last|phonetic|count)$/u.exec(
        command,
      ) ?? [];
    const edge = direction === "first" || direction === "last";
    if (
      !unit ||
      !direction ||
      (unit === "lines") !== (direction === "count") ||
      ((edge || direction === "spell") && unit !== "word") ||
      (direction === "phonetic" && unit !== "word" && unit !== "character")
    )
      return { result: "unsupported_command", speech: [] };
    const start = items.findIndex((item) => item.id === cursor.id);
    // The cursor can be offscreen when jumping to a visible word.
    if ((!edge || start >= 0) && !samePassage(items[start], cursor)) {
      this.reset();
      return { result: "cursor_lost", speech: [] };
    }
    if (!samePassage(this.position?.item, cursor)) this.reset();
    if (direction === "count") {
      const count = Array.from(spans("line", redact(cursor.name), cursor)).length;
      if (!count) return { result: "not_found", speech: [] };
      const form = plural.select(count);
      const noun = form === "one" ? "строка" : form === "few" ? "строки" : "строк";
      return { result: "read", speech: [`${count} ${noun}`] };
    }
    const step =
      direction === "previous" || direction === "last"
        ? -1
        : direction === "next" || direction === "first"
          ? 1
          : 0;
    const origin = direction === "first" ? 0 : direction === "last" ? items.length - 1 : start;
    for (let i = origin; i >= 0 && i < items.length; ) {
      const item = items[i];
      if (!item) break;
      const { first, last, text, parts } = passage(unit, items, i);
      const offset =
        !edge && i === start
          ? (parts[i - first]?.index ?? 0) + (this.position?.offset ?? 0)
          : step > 0
            ? -1
            : text.length;
      const span = choose(spans(unit, text, item), offset, step);
      if (span) {
        const speech = [speak(span.segment, direction)];
        if (!step) {
          // A wider read must not move us away from a character or an inline link.
          if (
            first === last &&
            (offset < span.index || offset >= span.index + span.segment.length)
          ) {
            this.position = { item, offset: span.index };
          }
          return { result: "read", speech };
        }
        const target = parts.findLast((part) => part.index <= span.index);
        if (!target) break;
        this.position = { item: target.item, offset: span.index - target.index };
        return target.item.id === cursor.id
          ? { result: "moved", speech }
          : { result: "moved", speech, move: target.item };
      }
      if (!step) return { result: "not_found", speech: [] };
      i = step > 0 ? last + 1 : first - 1;
    }
    return { result: edge ? "not_found" : "end_of_group", speech: [] };
  }
}
