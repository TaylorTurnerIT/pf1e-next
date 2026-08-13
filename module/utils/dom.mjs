// ------------------------
// Animation
// ------------------------

/**
 * Slide Up
 *
 * @param {HTMLElement} elem - Element to animate
 * @param {object} options - Additional options
 * @param {number} [options.duration=200] - Duration in milliseconds for the animation to last.
 * @param {boolean} [options.animate] - Indicate whether animation should be skipped or executed. Same as setting duration of zero.
 * @param {boolean} [options.remove] - Remove the element at the end of the animation
 * @returns {Animation} - Created animation
 */
export function slideUp(elem, options = {}) {
  const height = elem.scrollHeight;
  if (options.animate === false) options.duration = 0;

  if (options.remove) elem.inert = true;

  elem.style.overflow = "hidden"; // Don't overlap collpsing contents

  const animation = elem.animate(
    [
      { height: `${height}px`, opacity: 1 },
      { height: "0px", opacity: 0 },
    ],
    {
      duration: options.duration ?? 200,
      easing: "ease-in",
    },
  );

  animation.finished.then(() => {
    if (options.remove) elem.remove();
    else if (options.hide) elem.style.display = "none";
    elem.style.overflow = "";
  });

  return animation;
}

/**
 * Slide Down
 *
 * @param {HTMLElement} elem - Element to animate
 * @param {object} options - Additional options
 * @param {number} [options.duration=200] - Duration in milliseconds for the animation to last.
 * @param {boolean} [options.animate] - Indicate whether animation should be skipped or executed. Same as setting duration of zero.
 * @returns {Animation} - Resulting animation
 */
export function slideDown(elem, options = {}) {
  elem.style.display = ""; // Undo any display:none
  elem.style.height = "auto";

  const height = elem.scrollHeight;

  if (options.animate === false)
    options.duration = 0;

  const anim = elem.animate(
    [
      { height: "0px", opacity: 0 },
      { height: `${height}px`, opacity: 1 },
    ],
    {
      duration: options.duration ?? 200,
      easing: "ease-out",
    },
  );

  anim.finished.then(() => {
    elem.style.height = "";
  });

  return anim;
}
