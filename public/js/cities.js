const cityLabels = new Map([
  ["Алматы", "Almaty"],
  ["Астана", "Astana"],
  ["Шымкент", "Shymkent"],
  ["Караганда", "Karaganda"],
  ["Актобе", "Aktobe"],
  ["Тараз", "Taraz"],
  ["Павлодар", "Pavlodar"],
  ["Усть-Каменогорск", "Ust-Kamenogorsk"],
  ["Семей", "Semey"],
]);

export function cityLabelFor(city) {
  return cityLabels.get(city) ?? city ?? "";
}
