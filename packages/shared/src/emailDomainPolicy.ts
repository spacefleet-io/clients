export type EmailDomainBlockSource = "local_allow" | "local_deny" | "upstream";

export type EmailDomainDecision = {
  allowed: boolean;
  reason?: "disposable_domain";
  source?: EmailDomainBlockSource;
  matchedDomain?: string;
  normalizedDomain?: string;
};

/**
 * ACCT-AUTH-01: an address SpaceFleet can mail by its form: a local part and a domain of two or more non-empty labels,
 * the last one at least two characters, no spaces and one `@`. `name@spacefleet.` or `name@localhost` cannot be mailed:
 * SES refuses them at RCPT TO, so the account they would make could never be verified.
 */
export const isEmailAddressForm = (email: string) => /^[^\s@]+@(?:[^\s@.]+\.)+[^\s@.]{2,}$/.test(email);

export const normalizeDomain = (input: string) => input.trim().toLowerCase().replace(/\.+$/, "");

export const splitDomainList = (value?: string | null) =>
  String(value ?? "")
    .split(/[,\n;]/)
    .map((entry) => normalizeDomain(entry))
    .filter(Boolean);

export const parseDomainSet = (domains: string[]) => new Set(domains.map(normalizeDomain).filter(Boolean));

export const extractEmailDomain = (email: string) => {
  const at = email.lastIndexOf("@");
  if (at < 0) return "";
  return normalizeDomain(email.slice(at + 1));
};

export const findMatchingDomainOrParent = (domain: string, set: Set<string>) => {
  if (set.has(domain)) return domain;
  const parts = domain.split(".");
  for (let i = 1; i < parts.length - 1; i += 1) {
    const parent = parts.slice(i).join(".");
    if (set.has(parent)) return parent;
  }
  return null;
};

export const evaluateEmailDomainAgainstSets = (
  email: string,
  options: {
    allowSet: Set<string>;
    denySet: Set<string>;
    upstreamSet: Set<string>;
  }
): EmailDomainDecision => {
  const normalizedDomain = extractEmailDomain(email);
  if (!normalizedDomain) return { allowed: true };

  const allowMatch = findMatchingDomainOrParent(normalizedDomain, options.allowSet);
  if (allowMatch) {
    return {
      allowed: true,
      source: "local_allow",
      matchedDomain: allowMatch,
      normalizedDomain,
    };
  }

  const denyMatch = findMatchingDomainOrParent(normalizedDomain, options.denySet);
  if (denyMatch) {
    return {
      allowed: false,
      reason: "disposable_domain",
      source: "local_deny",
      matchedDomain: denyMatch,
      normalizedDomain,
    };
  }

  const upstreamMatch = findMatchingDomainOrParent(normalizedDomain, options.upstreamSet);
  if (upstreamMatch) {
    return {
      allowed: false,
      reason: "disposable_domain",
      source: "upstream",
      matchedDomain: upstreamMatch,
      normalizedDomain,
    };
  }

  return { allowed: true, normalizedDomain };
};

