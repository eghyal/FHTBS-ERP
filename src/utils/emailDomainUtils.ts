export const PUBLIC_FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.id",
  "yahoo.co.uk",
  "ymail.com",
  "rocketmail.com",
  "hotmail.com",
  "hotmail.co.id",
  "outlook.com",
  "outlook.co.id",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "mail.com",
  "email.com",
  "aol.com",
  "zoho.com",
  "protonmail.com",
  "proton.me",
  "gmx.com",
  "gmx.net",
  "tutanota.com",
  "tutamail.com",
  "yandex.com",
  "yandex.ru",
]);

export const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "10minutemail.com",
  "tempmail.com",
  "temp-mail.org",
  "yopmail.com",
  "throwaway.email",
  "sharklasers.com",
  "trashmail.com",
  "dispostable.com",
  "getnada.com",
  "fakeinbox.com",
]);

export function isCorporateBusinessEmail(emailStr?: string | null): {
  isCorporate: boolean;
  domain: string;
  isFreeMail: boolean;
  isDisposable: boolean;
} {
  if (!emailStr || !emailStr.includes("@")) {
    return { isCorporate: false, domain: "", isFreeMail: false, isDisposable: false };
  }
  const email = emailStr.toLowerCase().trim();
  const domain = email.split("@")[1]?.trim() || "";
  if (!domain || !domain.includes(".")) {
    return { isCorporate: false, domain, isFreeMail: false, isDisposable: false };
  }
  const isFreeMail = PUBLIC_FREE_EMAIL_DOMAINS.has(domain);
  const isDisposable = DISPOSABLE_EMAIL_DOMAINS.has(domain);
  return {
    isCorporate: !isFreeMail && !isDisposable && domain.length >= 4,
    domain,
    isFreeMail,
    isDisposable,
  };
}
