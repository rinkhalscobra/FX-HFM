/** Canvas labels use the same readable text color as the surrounding interface. */
export const getChartLabelColor = () =>
  getComputedStyle(document.documentElement).getPropertyValue('--ref-muted').trim();
