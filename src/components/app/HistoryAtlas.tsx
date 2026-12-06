import {useState} from "react";
import {useI18n} from "@/lib/i18n";
import {Input} from "@/components/ui/input";
import {Button} from "@/components/ui/button";
export function HistoryAtlas(){const {t}=useI18n();const [year,setYear]=useState("1918");return <section className="space-y-4 rounded-xl border bg-card p-5"><h2 className="text-xl font-semibold">{t("history_atlas")}</h2><label className="grid gap-2 text-sm">{t("subject_year")}<Input type="number" value={year} onChange={e=>setYear(e.target.value)}/></label><p className="text-sm text-muted-foreground">{t("history_atlas_hint")}</p><a className="text-primary underline" href={"https://www.theworldthroughtime.com/app?year="+encodeURIComponent(year)} target="_blank" rel="noreferrer">{t("history_atlas_external")}</a><p><a className="text-primary underline" href="https://seshat-db.com/core/cliopatria/" target="_blank" rel="noreferrer">Cliopatria · Seshat Global History Databank</a></p></section>}
