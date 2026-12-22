// Neun rein synthetische Paarungen. Die erste Heim-ID entspricht der Testzuordnung.
export function spieltagHtml(tag: number) {
  const team = (id: number) => `<div class="teamwrapper">
    <a href="/sport/ergebnisse/handballmaenner-186~_gameplan-mannschafthandball${id}.html">
    <div class="teamname"><span class="nb-xs">Testclub ${id}</span></div></a></div>`;
  const zeilen = Array.from({ length: 9 }, (_, i) => `<tr class="sport-match">
    <td><span class="date">05.06.2027</span><div class="time">19:00</div></td>
    <td>${team(403 + 2*i)}${team(404 + 2*i)}</td><td class="erg"></td></tr>`);
  return `<html><head><title>2. Handball-Bundesliga 2026/27</title></head><body>
    <h2>${tag}. Spieltag</h2><table><tbody>${zeilen.join("")}</tbody></table></body></html>`;
}

export function rangliste(klein = false, anzahlSpiele = 9, zeilen = 18) {
  const berichte = ["sieg-gegen-club,team-366", "Spielbericht-Handball-Team,recken-238", "Spielbericht-Handball-Spiel,hc-100"];
  const raenge = klein ? [1, 1] : [1, 2, 3, 3, 3, 3, 3, 8, 8, 10, 10, 12, 12, 12, 12, 12, 17, 18];
  const team = (i: number, artikel?: string) => {
    const id = (klein ? 407 : 100) + i;
    const href = artikel ? `/sport/handball/${artikel}.html` : `/_gameplan-mannschafthandball${id}.html`;
    return `<div class="teamwrapper"><a href="${href}"><span class="nb-xs">Club ${id}</span><span class="ob-xs">C</span></a></div>`;
  };
  const spiele = raenge.slice(0, raenge.length / 2).map((_, i) => {
    const artikel = klein ? undefined : berichte[i];
    return `<tr class="sport-match"><td class="date">28.08.</td><td>${team(i*2, artikel)}${team(i*2+1, artikel)}</td><td class="finalresult">31:30</td></tr>`;
  });
  const tabelle = raenge.map((rang, i) => `<tr><td>${rang}</td><td>${team(i)}</td><td>1 1 0 0 +1 31:30 2:0</td></tr>`);
  return `<h1>${klein ? 2 : 1}. Bundesliga 2026/27</h1><h2>1. Spieltag</h2><table>${spiele.slice(0, anzahlSpiele).join("")}</table>
    <h2>Tabelle 1. Spieltag</h2><table>${tabelle.slice(0, zeilen).join("")}</table>`;
}
