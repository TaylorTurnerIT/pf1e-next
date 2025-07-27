/**
 * Flatten an object so that all nested objects are converted to dot-notation keys
 *
 * @param {object} object - The object to flatten
 * @param {number} depth - Track the recursion depth to prevent overflow
 * @returns {object} The flattened object
 */
export function flattenObject(object, depth = 0) {
  if (depth > 100) throw new Error("Maximum object flattening depth exceeded");
  const flattened = {};
  for (const [k, v] of Object.entries(object)) {
    const t = Object.prototype.toString.call(v).slice(8, -1);
    if (t === "Object") {
      if (isEmpty(v)) flattened[k] = v;
      const inner = flattenObject(v, depth + 1);
      for (const [ik, iv] of Object.entries(inner)) {
        flattened[`${k}.${ik}`] = iv;
      }
    } else flattened[k] = v;
  }
  return flattened;
}

/**
 * Expand a flattened object so that all dot-notation keys are converted to nested objects
 * Arrays are preserved as-is.
 *
 * @param {object} object - The object to expand
 * @returns {object} The expanded object
 */
export function expandObject(object) {
  const expanded = {};
  for (const [k, v] of Object.entries(object)) {
    setProperty(expanded, k, v);
  }
  return expanded;
}

/**
 * Set a property on an object using dot-notation
 *
 * @param {object} object - The object to modify
 * @param {string} path - The dot-notation path to the property
 * @param {*} value - The value to set
 */
export function setProperty(object, path, value) {
  const parts = path.split(".");
  const last = parts.pop();
  const parent = parts.reduce((o, p) => o[p] || (o[p] = {}), object);
  parent[last] = value;
}

/**
 * Determine whether an object has a property at a given path
 *
 * @param {object} object - The object to test
 * @param {string} path - The dot-notation path to the property
 * @returns {boolean} Whether the object has a property at the given path
 */
export function hasProperty(object, path) {
  if (path === undefined) throw new Error("'path' must be defined");
  if (typeof object !== "object") return false;
  const parts = path.split(".");
  const last = parts.pop();
  const parent = parts.reduce((o, p) => o[p] || (o[p] = {}), object);
  if (typeof parent !== "object") return false;
  return last in parent;
}

/**
 * Get a property from an object using dot-notation
 *
 * @param {object} object - The object from which to retrieve the property
 * @param {string} path - The dot-notation path to the property
 * @returns {*} The value of the property
 */
export function getProperty(object, path) {
  const parts = path.split(".");
  const last = parts.pop();
  const parent = parts.reduce((o, p) => o[p] || (o[p] = {}), object);
  return parent[last];
}

/**
 * Delete property at the declared path.
 *
 * @param {object} obj - Object
 * @param {string|string[]} path - Path or path parts.
 * @param {boolean} recursive - If true, parent objects are also deleted if they no longer hold anything
 */
export function unsetProperty(obj, path, recursive = true) {
  if (!Array.isArray(path)) path = path.split(".");

  const key = path.shift();

  // Nested
  if (path.length) {
    unsetProperty(obj[key], path, recursive);
    if (recursive && isEmpty(obj[key])) {
      delete obj[key];
    }
  }
  // Delete child directly
  else {
    delete obj[key];
  }
}

/**
 * Determine whether an object or object like value is empty
 *
 * @param {object | Array<unknown> | null} object - The object to test
 * @returns {boolean} Whether the object is empty
 */
export function isEmpty(object) {
  if (Array.isArray(object)) return object.length === 0;
  else if (object instanceof Object) return Object.keys(object).length === 0;
  else if (object === undefined || object === null) return true;
  else return false;
}

/**
 * Determine whether value has content and isn't falsy.
 *
 * @param {*} value - Anything
 * @param path
 * @returns {boolean} - Has content
 */
export function isDefined(value) {
  if (Array.isArray(value)) return value.length > 0;
  else if (value instanceof Object) return Object.keys(value).length > 0;
  else return !!value;
}

/**
 * Generate an object containing all properties in `other` that differ from those in `original`.
 * If a property is an object, the function will recurse into that object.
 * If a property is an array, the function will consider empty arrays to be equal, arrays with partially unequal contents are considered wholly unequal; otherwise, it will consider arrays to be the same.
 * If a property is a primitive, the function will compare the values directly.
 *
 * @param {object} original - The original object to compare against
 * @param {object} other - The object whose properties should be compared to the original
 * @returns {object} An object containing all properties in `other` that differ from those in `original`
 */
export function diffObject(original, other) {
  /**
   * Recursively compare two objects, returning an object containing all properties in `other` that differ from those in `original`.
   *
   * @param {*} original - The original object to compare against
   * @param {*} other - The object whose properties should be compared to the original
   * @returns {[boolean, object]} An array containing a boolean indicating whether the objects are different, and an object containing all properties in `other` that differ from those in `original`
   */
  function _diff(original, other) {
    // If the two objects are identical, return false
    if (original === other) return [false, null];

    // If either object is not an object, compare the values directly
    if (!(original instanceof Object) || !(other instanceof Object)) {
      return [original !== other, other];
    }

    if (Array.isArray(original) && Array.isArray(other)) {
      // If both arrays are empty, return false
      if (original.length === 0 && other.length === 0) return [false, null];
      // If they are of different length, return false
      if (original.length !== other.length) return [true, other];

      // Check individual entries
      for (let i = 0; i < original.length; i++) {
        const o0 = original[i],
          o1 = other[i];
        const [isDifferent, difference] = _diff(o0, o1);
        if (isDifferent) return [true, other];
      }

      // Otherwise they should be identical
      return [false, null];
    }

    // If both objects are empty, return false
    if (isEmpty(original) && isEmpty(other)) return [false, null];

    // Otherwise, compare the objects
    const diff = {};
    for (const [k, v] of Object.entries(other)) {
      const [isDifferent, difference] = _diff(original[k], v);
      if (isDifferent) diff[k] = difference;
    }
    return [!isEmpty(diff), diff];
  }

  // Ensure both objects are objects
  if (!(original instanceof Object) || !(other instanceof Object)) {
    throw new Error("Both arguments must be objects");
  }

  // Compare the objects
  const [isDifferent, difference] = _diff(original, other);
  return isDifferent ? difference : {};
}

/**
 * Merges the contents of the second object into the first object, recursively.
 *
 * @param {object} first - The object to insert values into.
 * @param {object} second - The object to get values from.
 * @returns {object} The merged result.
 */
export function mergeObject(first, second) {
  // Return non-object immediately
  if (typeof second !== "object" || second === undefined || second === null) {
    return second;
  }
  // Parse array
  if (second instanceof Array) {
    const result = [];
    for (let a = 0; a < second.length; a++) {
      result.push(mergeObject({}, second[a]));
    }
    return result;
  }
  // Parse object
  const result = typeof first === "object" ? first : {};
  for (const [k, v] of Object.entries(second)) {
    result[k] = mergeObject(result[k], v);
  }
  return result;
}

/**
 * Prune useless data from object.
 *
 * @param {object} obj - Object to prune
 * @param {object} [options] - Additional options
 * @param {boolean} [options.allowNull=false] - Allow nulls
 * @param {boolean} [options.allowBlank=false] - Allow blank string values
 */
export function pruneObject(obj, { allowNull = false, allowBlank = false } = {}) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) {
      delete obj[key];
    } else if (value === null) {
      if (!allowNull) delete obj[key];
    } else if (value === "") {
      if (!allowBlank) delete obj[key];
    } else if (typeof value === "object") {
      pruneObject(value, { allowNull, allowBlank });
      if (isEmpty(value)) delete obj[key];
    }
  }
}

/**
 * Sluggify a string.
 *
 * This function will take a given string and strip it of non-machine-safe
 * characters, so that it contains only lowercase alphanumeric characters and
 * hyphens.
 *
 * @param {string} string String to sluggify.
 * @returns {string} The sluggified string
 */
export function sluggify(string) {
  return string
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .replace(/\s+|-{2,}/g, "-");
}
