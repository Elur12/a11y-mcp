const source = "https://support.apple.com/guide/voiceover/use-hot-spots-vo14092/10/mac/27";
const numbered = (prefix: string) => Array.from({ length: 10 }, (_, i) => `${prefix}+${i}`);

function entry(action: string, keys: string[], description: string, boundary = "not_found") {
  return {
    id: `spot.${action}`,
    keys,
    group: "web" as const,
    description,
    source,
    status: "simulated" as const,
    boundary,
  };
}

export const spotCommands = [
  entry(
    "read",
    numbered("VO+Command"),
    "Describe the location in params.slot (0–9) without moving focus or the cursor.",
  ),
  entry(
    "watch",
    numbered("VO+Command+Shift"),
    "Toggle change announcements for params.slot (0–9). Use reader_listen to wait for updates.",
  ),
  entry("clear", [], "Remove the location and stop watching params.slot (0–9)."),
  entry(
    "chooser",
    ["VO+Shift+X"],
    "Preview the first available numbered hot spot. Use spot.next or spot.previous to browse, then spot.select to move.",
  ),
  entry(
    "next",
    [],
    "Preview the next available hot spot in number order without moving. Starts at the first number.",
    "end_of_group",
  ),
  entry(
    "previous",
    [],
    "Preview the previous available hot spot without moving. Starts at the last number.",
    "end_of_group",
  ),
  entry(
    "select",
    [],
    "Move the reader cursor to the last previewed hot spot if unchanged. Keeps keyboard focus in place.",
  ),
];
