import { expect,it } from "vitest";
import { kalenderAdresse, leseKalender } from "./ics-abruf";
it("übernimmt Webcal nur als HTTPS",()=>expect(kalenderAdresse("webcal://calendar.example.test/a")).toBe("https://calendar.example.test/a"));
it.each(["http://calendar.example.test/a","https://localhost/a","https://calendar.example.test:3000/a"])("lehnt ungeeignete Adressen lokal ab: %s",url=>expect(()=>kalenderAdresse(url)).toThrow());
const event="BEGIN:VEVENT\r\nUID:probe\r\nDTSTART:20270501T100000Z\r\nEND:VEVENT\r\n";
const kalender=(text:string)=>"BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"+text+"END:VCALENDAR";
it("liest einen vollständigen Kalender", async()=>expect((await leseKalender(kalender(event))).probe?.type).toBe("VEVENT"));
it.each([kalender(""),kalender(event+event),kalender(event).slice(0,-4),kalender(event.replace("UID:probe",""))])("stoppt bei unvollständigen oder mehrdeutigen Daten",async text=>{await expect(leseKalender(text)).rejects.toThrow()});

it("entscheidet pro UID zuerst nach SEQUENCE, dann LAST-MODIFIED", async () => {
  const version = (nr: number, tag: string) => event.replace("DTSTART",
    `SEQUENCE:${nr}\r\nLAST-MODIFIED:202704${tag}T120000Z\r\nSUMMARY:${tag}\r\nDTSTART`);
  const a = version(2, "02"), b = version(2, "03"), c = version(1, "04");
  for (const daten of [a+b+c, c+b+a]) {
    expect((await leseKalender(kalender(daten))).probe).toMatchObject({ uid: "probe", summary: "03" });
  }
});
