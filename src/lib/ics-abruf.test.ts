import { expect,it } from "vitest";
import { kalenderAdresse, leseKalender } from "./ics-abruf";
it("übernimmt Webcal nur als HTTPS",()=>expect(kalenderAdresse("webcal://calendar.example.test/a")).toBe("https://calendar.example.test/a"));
it.each(["http://calendar.example.test/a","https://localhost/a","https://calendar.example.test:3000/a"])("lehnt ungeeignete Adressen lokal ab: %s",url=>expect(()=>kalenderAdresse(url)).toThrow());
const event="BEGIN:VEVENT\r\nUID:probe\r\nDTSTART:20270501T100000Z\r\nEND:VEVENT\r\n";
const kalender=(text:string)=>"BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"+text+"END:VCALENDAR";
it("liest einen vollständigen Kalender", async()=>expect((await leseKalender(kalender(event))).probe?.type).toBe("VEVENT"));
it.each([kalender(""),kalender(event+event),kalender(event).slice(0,-4),kalender(event.replace("UID:probe",""))])("stoppt bei unvollständigen oder mehrdeutigen Daten",async text=>{await expect(leseKalender(text)).rejects.toThrow()});
