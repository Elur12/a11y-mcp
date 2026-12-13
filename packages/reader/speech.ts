import type { Item } from "../chromium/ax.js";
import { controls, frames } from "../roles.js";

const roles: Record<string, string> = {
  main: "основная область",
  form: "форма",
  banner: "баннер",
  navigation: "навигация",
  contentinfo: "нижний колонтитул",
  search: "поиск",
  complementary: "дополнительная область",
  heading: "заголовок",
  link: "ссылка",
  button: "кнопка",
  textbox: "текстовое поле",
  searchbox: "поле поиска",
  combobox: "поле со списком",
  spinbutton: "счётчик",
  checkbox: "флажок",
  radio: "радиокнопка",
  switch: "переключатель",
  tab: "вкладка",
  menuitem: "пункт меню",
  option: "вариант",
  image: "изображение",
  img: "изображение",
  Canvas: "изображение",
  generic: "группа",
  region: "область",
  group: "группа",
  list: "список",
  listitem: "пункт списка",
  article: "статья",
  blockquote: "цитата",
  table: "таблица",
  grid: "сетка",
  treegrid: "древовидная таблица",
  row: "строка",
  cell: "ячейка",
  gridcell: "ячейка сетки",
  rowheader: "заголовок строки",
  dialog: "диалог",
  alertdialog: "диалог с предупреждением",
  Iframe: "фрейм",
  iframe: "фрейм",
  IframePresentational: "фрейм",
  tree: "дерево",
  treeitem: "элемент дерева",
  listbox: "список выбора",
  menu: "меню",
  menubar: "строка меню",
  menuitemcheckbox: "пункт меню с флажком",
  menuitemradio: "переключатель меню",
  MenuListPopup: "варианты",
  tablist: "список вкладок",
  tabpanel: "панель вкладки",
  radiogroup: "группа радиокнопок",
  slider: "ползунок",
  scrollbar: "полоса прокрутки",
  progressbar: "индикатор выполнения",
  meter: "индикатор",
  toolbar: "панель инструментов",
  DisclosureTriangle: "кнопка раскрытия",
  feed: "лента",
  figure: "рисунок",
  term: "термин",
  definition: "определение",
  note: "примечание",
  math: "формула",
  directory: "каталог",
  columnheader: "заголовок столбца",
};

export function describe(item: Item, captions: boolean): string {
  if (item.role === "StaticText") return item.name;
  const role = roles[item.role] ?? "элемент";
  let parts = [item.name, role];
  if (captions) {
    if (item.role === "heading" && item.level !== undefined)
      parts = [`уровень заголовка: ${item.level}`, item.name];
    if (item.role === "link") parts = [role, item.name];
    if (item.role === "main" && !item.name) parts = ["main"];
    if (frames.has(item.role)) parts = [item.name, item.frameBusy ? "сайт кадр занят" : "", "кадр"];
    if (item.emptyTextInput !== undefined) {
      parts = [[item.name, "можно редактировать текст"].filter(Boolean).join(" ")];
      if (item.emptyTextInput) parts.push("пустой");
    }
    if (item.disabled) parts.unshift("недоступно");
  } else if (!item.name && (controls.has(item.role) || item.role === "link")) {
    parts.push("без имени");
  }
  if (item.modal) parts.push("модальный");
  if (item.roleDescription) parts.push(item.roleDescription);
  if (item.visited) parts.push("посещённая");
  if (item.popup && item.popup !== "false" && item.role !== "combobox")
    parts.push("всплывающее меню");
  if (item.range) parts.push(item.range);
  if (item.position && item.total) parts.push(`${item.position} из ${item.total}`);
  if (item.current && item.current !== "false") parts.push("текущий элемент");
  if (item.readonly) parts.push("только чтение");
  if (item.level !== undefined && (!captions || item.role !== "heading"))
    parts.push(`уровень ${item.level}`);
  if (item.checked === "true") parts.push("отмечено");
  if (item.checked === "false") parts.push("не отмечено");
  if (item.checked === "mixed") parts.push("частично отмечено");
  if (item.expanded !== undefined) parts.push(item.expanded ? "развёрнуто" : "свёрнуто");
  if (item.pressed === "true") parts.push("нажата");
  if (item.pressed === "false") parts.push("не нажата");
  if (item.pressed === "mixed") parts.push("нажата частично");
  if (item.selected === true) parts.push("выбрано");
  if (item.required) parts.push("обязательное поле");
  if (item.disabled && !captions) parts.push("недоступно");
  if (item.invalid) parts.push("недопустимое значение");
  if (item.description !== item.name) parts.push(item.description);
  return parts.filter(Boolean).join(", ");
}
