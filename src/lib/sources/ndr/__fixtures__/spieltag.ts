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
