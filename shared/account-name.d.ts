export interface AccountNameUser {
  displayName?: string | null;
}

export interface AccountNameHub {
  linked?: boolean;
  hub?: {
    nickname?: string | null;
    username?: string | null;
  } | null;
}

export function accountDisplayName(
  user?: AccountNameUser | null,
  hub?: AccountNameHub | null,
): string;
