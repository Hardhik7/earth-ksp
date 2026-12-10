export function setProperty(element, key, value) {
  if (element[key] !== value) element[key] = value;
}

export function setAttribute(element, key, value) {
  const text = String(value);
  if (element.getAttribute(key) !== text) element.setAttribute(key, text);
}
