/**
 * Convert an arbitrary DOM element input into an array of elements
 *
 * @param {Node|Node[]|NodeList} elements - The element(s) to convert to an array
 * @returns {HTMLElement[]} - The array of elements
 */
function convertToElementsArray(elements) {
  if (elements instanceof NodeList) {
    elements = Array.from(elements);
  } else if (!Array.isArray(elements)) {
    elements = [elements];
  }

  return elements;
}

// ------------------------
// Animations
// ------------------------

/**
 * Prepare a given dom element for slide animation.
 *
 * @param {HTMLElement} element - The element to be prepared
 * @param {number} duration - The duration of the slide animation, in milliseconds
 */
function prepElementForSlide(element, duration) {
  Object.assign(element.style, {
    overflow: "hidden",
    height: "0",
    transitionProperty: "height, margin, padding",
    transitionDuration: duration + "ms",
    transitionTimingFunction: "ease-in-out",
    boxSizing: "border-box",
  });
}

/**
 * Clean up an element after a slide animation.
 *
 * @param {HTMLElement} element - The element to be cleaned up
 */
function cleanUpElementAfterSlide(element) {
  element.style.removeProperty("height");
  element.style.removeProperty("overflow");
  element.style.removeProperty("transition-duration");
  element.style.removeProperty("transition-property");
  element.style.removeProperty("transition-timing-function");
  element.style.removeProperty("box-sizing");
}

/**
 * Animate a DOM element to slide out of view.
 *
 * @param {Node|Node[]|NodeList} root - The element(s) to be slid up
 * @param {object} options - A list of options.
 * @param {boolean} [options.remove] - Remove the element at the end of the animation
 * @param {Function} [options.callback] - A callback to execute at the end of the animation
 * @param {number} [options.duration] - Duration in milliseconds for the animation to last. Calculated based on element
 *                                      height if not explicitly provided.
 * @param {string} [options.addClass] - A class to add to the element at the end of the animation
 * @param {string} [options.removeClass] - A class to remove from the element at the end of the animation
 * @param {boolean} [options.animate] - Indicate whether animation should be skipped or executed
 */
export function slideUp(root, options = {}) {
  const elements = convertToElementsArray(root);

  options = Object.assign(
    {
      remove: false,
      callback: null,
      duration: 200,
      addClass: null,
      removeClass: null,
      animate: true,
    },
    options
  );

  for (const element of elements) {
    if (element.classList.contains("animating")) return;
    element.classList.add("animating");

    element.style.height = element.offsetHeight + "px";
    element.offsetHeight; // Magic; Forces reflow, needed for animation to happen.
    prepElementForSlide(element, options.animate ? options.duration : 0);

    const callbackFunc = options.animate ? setTimeout : (cb, _duration) => cb();
    callbackFunc(() => {
      element.style.display = "none";
      cleanUpElementAfterSlide(element);
      options.callback?.();

      if (options.remove) element.remove();

      if (options.addClass) {
        element.classList.add(options.addClass);
      }

      if (options.removeClass) {
        element.classList.remove(options.removeClass);
      }

      element.classList.remove("animating");
    }, options.duration);
  }
}

/**
 * Animate a DOM element to slide into view.
 *
 * @param {Node|Node[]|NodeList} root - The element(s) to be slid up
 * @param {object} options - A list of options.
 * @param {Function} [options.callback] - A callback to execute at the end of the animation
 * @param {number} [options.duration] - Duration in milliseconds for the animation to last. Calculated based on element
 *                                      height if not explicitly provided.
 * @param {string} [options.addClass] - A class to add to the element at the end of the animation
 * @param {string} [options.removeClass] - A class to remove from the element at the end of the animation
 * @param {boolean} [options.animate] - Indicate whether animation should be skipped or executed
 */
export function slideDown(root, options = {}) {
  const elements = convertToElementsArray(root);

  options = Object.assign(
    {
      callback: null,
      duration: 200,
      addClass: null,
      removeClass: null,
      animate: true,
    },
    options
  );

  for (const element of elements) {
    if (element.classList.contains("animating")) return;
    element.classList.add("animating");

    element.style.removeProperty("display");
    let display = getComputedStyle(element).display;
    if (display === "none") display = "block";
    element.style.display = display;

    const height = element.offsetHeight;
    prepElementForSlide(element, options.animate ? options.duration : 0);
    element.offsetHeight; // Magic; Forces reflow, needed for animation to happen.
    element.style.height = height + "px";

    const callbackFunc = options.animate ? setTimeout : (cb, _duration) => cb();
    callbackFunc(() => {
      cleanUpElementAfterSlide(element);
      element.style.removeProperty("display");
      options.callback?.();

      if (options.addClass) {
        element.classList.add(options.addClass);
      }
      if (options.removeClass) {
        element.classList.remove(options.removeClass);
      }

      element.classList.remove("animating");
    }, options.duration);
  }
}
