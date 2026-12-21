type Rechte = {
  vereinId: string | null;
  istAdmin: boolean;
  istAdminLesend: boolean;
  istSystemAdmin: boolean;
};

export function gleicheRechte(token: Partial<Rechte>, aktuell: Rechte) {
  return aktuell.vereinId === (token.vereinId ?? null)
    && aktuell.istAdmin === !!token.istAdmin
    && aktuell.istAdminLesend === !!token.istAdminLesend
    && aktuell.istSystemAdmin === !!token.istSystemAdmin;
}
