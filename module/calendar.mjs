/**
 * Golarian Calendar
 */
export class GolarianCalendarData extends foundry.data.CalendarData {
  /**
   * Earth year offset
   */
  static YEAR_OFFSET = 2_700;

  /**
   * Set world time based on Earth time
   *
   * @example
   * Set current date
   * ```js
   * const d = new Date();
   * const day = d.getDate();
   * const year = d.getFullYear();
   * const month = d.getMonth();
   * game.time.calendar.set({ day, year, month, hour:12, minute:0, second:0 });
   * ```
   *
   * @experimental
   * @param {object} components - Components as accepted by `game.time.set()`
   * @returns {ReturnType<typeof game.time.set>} - Result from `game.time.set(...)`
   */
  async setEarthTime(components = {}) {
    if ("year" in components) components.year += this.constructor.YEAR_OFFSET;
    return game.time.set(components);
  }

  /**
   * Get current Earth time components
   *
   * @returns {object} - Current time
   */
  getEarthTime() {
    // Construct time components structure from current
    const d = new Date();
    const year = d.getFullYear();
    const gregorian = game.time.earthCalendar;
    const isLeapYear = gregorian.isLeapYear(year);
    const month = d.getMonth();
    // Foundry tracks days from start of year, months are untracked in data form
    let day = d.getDate();
    const months = gregorian.months.values;
    for (let i = 0; i < month; i++) {
      if (isLeapYear) day += months[i].leapDays ?? months[i].days;
      else day += months[i].days;
    }

    const hour = d.getHours();
    const minute = d.getMinutes();
    const second = d.getSeconds();

    return { day, year, hour, minute, second };
  }

  /**
   * Synchronizes world time with canonical time in terms of Earth-Golarion equivalency.
   *
   * Hours, minutes and seconds are preserved from current world time unless explicitly given.
   *
   * @experimental
   * @param {object} [options] - Additional options
   * @param {number} [options.hour] - Exact hours
   * @param {number} [options.minute] - Exact minutes
   * @param {number} [options.second] - Exact seconds
   * @returns {ReturnType<typeof this.setEarthTime>} - Result from `game.time.set(...)`
   */
  async setCanonical({ hour, minute, second } = {}) {
    // Preserve part of old time if undefined
    const currentTime = game.time.components;
    hour ??= currentTime.hour;
    minute ??= currentTime.minute;
    second ??= currentTime.second;

    const components = this.getEarthTime();
    components.hour = hour;
    components.second = second;
    components.minute = minute;

    return this.setEarthTime(components);
  }

  /**
   * Set world time to current actual time.
   *
   * @returns {Promise} - Result from `game.time.set(...)`
   */
  async setCurrentTime() {
    const components = this.getEarthTime();
    return game.time.set(components);
  }

  /**
   * @deprecated - In favor of {@link setCanonical()}. To be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @param {typeof this.setCanonical} options
   * @returns {ReturnType<typeof this.setCanonical>}
   */
  async syncCanonical(options) {
    foundry.utils.logCompatibilityWarning(
      "GolarianCalendarData#syncCanonical() is deprecated in favor of setCanonical()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );
    return this.setCanonical(options);
  }
}

/**
 * `init` hook handler.
 */
export function register() {
  // Golarian calendar is largely identical to Gregorian calendar
  // Source: https://paizo.com/community/blog/v5748dyo5la5m?Time-on-GolarionDays-of-the-Week
  const gregorian = CONFIG.time.earthCalendarConfig;
  const calendar = foundry.utils.deepClone(gregorian);

  calendar.name = "PF1.Calendar.Label";
  delete calendar.description;

  calendar.days.values = calendar.days.values.map((day) => ({
    ...day, // Copy Gregorian data
    name: `PF1.Calendar.Days.${day.ordinal}.Name`,
    abbreviation: undefined, // `PF1.Calendar.Days.${i}.Abbr`, // No official abbreviations
  }));

  calendar.months.values = calendar.months.values.map((month) => ({
    ...month, // Copy Gregorian data
    name: `PF1.Calendar.Months.${month.ordinal}.Name`,
    abbreviation: undefined, // `PF1.Calendar.Months.${i}.Abbr`, // No official abbreviations
  }));

  CONFIG.time.golarianCalendarConfig = calendar;
  CONFIG.time.golarianCalendarClass = GolarianCalendarData;

  // Register as active world calendar as expected by Foundry
  CONFIG.time.worldCalendarConfig = calendar;
  CONFIG.time.worldCalendarClass = GolarianCalendarData;

  console.debug("PF1 | Golarian calendar registered");
}

/**
 * `i18nInit` hook handler to localize calendar strings
 */
export function localize() {
  if (!CONFIG.time.golarianCalendarConfig) return; // In case registering failed or was disabled for some reason

  const calendar = CONFIG.time.golarianCalendarConfig;

  calendar.name = game.i18n.localize(calendar.name);
  calendar.description = game.i18n.localize(calendar.description);

  /*
  // Core calendar does not actually have the following localized
  for (const month of calendar.months.values) {
    month.name = game.i18n.localize(month.name);
    if (month.abbreviation) month.abbreviation = game.i18n.localize(month.abbreviation);
  }
  for (const day of calendar.days.values) {
    day.name = game.i18n.localize(day.name);
    if (day.abbreviation) day.abbreviation = game.i18n.localize(day.abbreviation);
  }
  */
}

/**
 * `setup` hook handler, when `game.time` has been initialized.
 */
export function finalize() {
  if (!CONFIG.time.golarianCalendarConfig) return; // In case registering failed or was disabled for some reason

  // Provide initialized golarian calendar even if something overrides world calendar
  game.time.golarianCalendar = new CONFIG.time.golarianCalendarClass(CONFIG.time.golarianCalendarConfig, {
    strict: true,
  });
}
