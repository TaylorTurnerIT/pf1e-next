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

  let parent = object;
  while (parts.length > 0) {
    const key = parts.shift();
    if (!(key in parent)) parent[key] = {};
    parent = parent[key];
  }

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

  let parent = object;
  while (parts.length > 0) {
    const key = parts.shift();
    parent = parent[key];
    if (!parent) return false;
  }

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

  let parent = object;
  while (parts.length > 0) {
    const key = parts.shift();
    parent = parent[key];
    if (!parent) return;
  }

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
  if (path.length > 0) {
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
  if (object === undefined || object === null) return true;
  if (Array.isArray(object)) return object.length === 0;
  if (typeof object === "object") return Object.keys(object).length === 0;
  return false;
}

/**
 * Remove empty objects
 *
 * @example
 * Cull entry, with exception for "system.skills"
 * @param _key
 * @param _path
 * ```js
 * utils.cullEmpty(entry, [["system", "skills"]]);
 * ```
 * @param {object} object - Object to cull
 * @param {Array<Array<string>>} exceptions - Array of path tuples
 */
export function cullEmpty(object, exceptions = [], _key = "", _path = []) {
  if (object === null) return;
  if (Array.isArray(object)) return;
  if (typeof object !== "object") return;

  const ignoreKeys = new Set(exceptions.filter((e) => e.length === 1).flat());

  for (const [key, value] of Object.entries(object)) {
    if (value === null) continue;
    if (ignoreKeys.has(key)) continue;

    const se = exceptions.filter((e) => e[0] === key && e.length > 1).map((s) => s.slice(1));

    cullEmpty(value, se, key, [..._path, key]);
    if (isEmpty(value)) {
      delete object[key];
    }
  }
}

/**
 * Determine whether value has content and isn't falsy.
 *
 * @param {*} value - Anything
 * @param path
 * @returns {boolean} - Has content
 */
export function isDefined(value) {
  if (value === undefined || value === null) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return !!value;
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

    // One is undefined
    if (original === undefined || other === undefined) {
      return [true, other];
    }

    // One is null
    if (original === null || other === null) {
      return [true, other];
    }

    // If either object is not an object, compare the values directly
    if (typeof original !== "object" || typeof other !== "object") {
      return [original !== other, other];
    }

    if (Array.isArray(original) && Array.isArray(other)) {
      // If both arrays are empty, return false
      if (original.length === 0 && other.length === 0) return [false, null];
      // If they are of different length, return false
      if (original.length !== other.length) return [true, other];

      // Check individual entries
      for (const [i, o0] of original.entries()) {
        const o1 = other[i];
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
  if (typeof original !== "object" || typeof other !== "object") {
    throw new TypeError("Both arguments must be objects");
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
  if (Array.isArray(second)) {
    const result = [];
    for (const element of second) {
      result.push(mergeObject({}, element));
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
  if (obj === null) return;
  if (obj === undefined) return;

  for (const [key, value] of Object.entries(obj)) {
    switch (value) {
      case undefined:
        delete obj[key];
        break;
      case null:
        if (!allowNull) delete obj[key];
        break;
      case "":
        if (!allowBlank) delete obj[key];
        break;
      default:
        if (Array.isArray(value)) {
          for (const entry of value) {
            pruneObject(entry, { allowNull, allowBlank });
          }
        } else if (typeof value === "object") {
          pruneObject(value, { allowNull, allowBlank });
          if (isEmpty(value)) delete obj[key];
        }
        break;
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
    .replaceAll(/[^a-z0-9]+/gi, " ")
    .trim()
    .replaceAll(/\s+|-{2,}/g, "-");
}
