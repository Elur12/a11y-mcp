function entry(id: string, action: string) {
  return {
    id: `scroll.${id}`,
    keys: [] as string[],
    group: "keyboard" as const,
    description: `In test mode, scroll the nearest vertical scroll area at the cursor ${action}. Check for newly loaded items. Recover a lost cursor with item.first and search again.`,
    source: "https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollTo",
    status: "simulated" as const,
    boundary: "end_of_group",
  };
}

export const scrollCommands = [
  entry("pageDown", "down one page"),
  entry("pageUp", "up one page"),
  entry("start", "to the top"),
  entry("end", "to the current bottom"),
];
