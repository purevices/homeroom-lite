// Mirrors links::valid in host/src/links.rs so the form rejects what the app would.
export function isMeetingLink(value: string) {
  const text = value.trim();
  // URL() quietly drops tabs and newlines inside a link; the host refuses them.
  if (/[\s\p{Cc}]/u.test(text)) return false;
  try {
    const url = new URL(text);
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      ["teams.microsoft.com", "teams.cloud.microsoft", "teams.live.com"].includes(url.hostname) &&
      (url.pathname.startsWith("/l/meetup-join/") || url.pathname.startsWith("/meet/"))
    );
  } catch {
    return false;
  }
}
