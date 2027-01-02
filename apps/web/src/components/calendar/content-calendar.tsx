"use client";

import { useQuery } from "@tanstack/react-query";
import type { CalendarEntry } from "@visora/api/contracts/calendar";
import { Badge } from "@visora/ui/components/badge";
import { Button } from "@visora/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@visora/ui/components/empty";
import { Skeleton } from "@visora/ui/components/skeleton";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";

import { LoadError } from "@/components/load-error";
import { orpc } from "@/utils/orpc";

const JAKARTA_TZ = "Asia/Jakarta";
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Current `YYYY-MM` in Jakarta time. */
function currentJakartaMonth(): string {
  const wib = new Date(Date.now() + WIB_OFFSET_MS);
  const year = wib.getUTCFullYear();
  const month = String(wib.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function shiftMonth(month: string, delta: number): string {
  const [year, m] = month.split("-").map(Number) as [number, number];
  const shifted = new Date(Date.UTC(year, m - 1 + delta, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Date representing the middle of the given `YYYY-MM` in Jakarta time for month heading formatting. */
function monthMidDate(month: string): Date {
  return new Date(`${month}-15T12:00:00+07:00`);
}

/** Jakarta `YYYY-MM-DD` key for grouping entries by day. */
function jakartaDayKey(date: Date): string {
  const wib = new Date(date.getTime() + WIB_OFFSET_MS);
  const year = wib.getUTCFullYear();
  const month = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const day = String(wib.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function groupByDay(entries: CalendarEntry[]) {
  const groups = new Map<string, CalendarEntry[]>();
  for (const entry of entries) {
    const key = jakartaDayKey(entry.publishAt);
    const list = groups.get(key);
    if (list) list.push(entry);
    else groups.set(key, [entry]);
  }
  return Array.from(groups.entries()).map(([dayKey, items]) => ({
    dayKey,
    date: items[0]!.publishAt,
    items,
  }));
}

export function ContentCalendar() {
  const t = useTranslations("calendar");
  const tFormats = useTranslations("campaign.designs.formats");
  const format = useFormatter();

  const [todayMonth] = useState(currentJakartaMonth);
  const [month, setMonth] = useState(todayMonth);

  const { data, isPending, refetch, isFetching } = useQuery(
    orpc.calendar.list.queryOptions({ input: { month } }),
  );

  const monthLabel = format.dateTime(monthMidDate(month), {
    month: "long",
    year: "numeric",
    timeZone: JAKARTA_TZ,
  });

  const days = data ? groupByDay(data.entries) : [];

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold text-foreground">{t("title")}</h1>
          <p className="text-xs text-muted-foreground">{t("subtitle")}</p>
        </div>

        <nav aria-label={t("navigation")} className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("previousMonth")}
            onClick={() => setMonth((current) => shiftMonth(current, -1))}
          >
            <ChevronLeftIcon />
          </Button>
          <span className="min-w-32 px-2 text-center text-sm font-semibold text-foreground">
            {monthLabel}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("nextMonth")}
            onClick={() => setMonth((current) => shiftMonth(current, 1))}
          >
            <ChevronRightIcon />
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={month === todayMonth}
            onClick={() => setMonth(todayMonth)}
          >
            {t("today")}
          </Button>
        </nav>
      </header>

      {isPending ? (
        <div className="flex flex-col gap-4">
          {Array.from({ length: 2 }, (_, groupIndex) => (
            <div key={groupIndex} className="flex flex-col gap-2">
              <Skeleton className="h-4 w-40" />
              <div className="divide-y overflow-hidden rounded-lg border bg-card">
                <div className="flex items-center gap-3 p-3">
                  <Skeleton className="size-12 shrink-0 rounded-sm" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <Skeleton className="h-3.5 w-1/2" />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : !data ? (
        <LoadError onRetry={() => void refetch()} retrying={isFetching} />
      ) : days.length === 0 ? (
        <Empty className="border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarIcon />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>{t("empty.description")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" nativeButton={false} render={<Link href="/home" />}>
              {t("empty.action")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-6">
          {days.map(({ dayKey, date, items }) => (
            <section key={dayKey} className="flex flex-col gap-2">
              <h2 className="text-xs font-semibold text-muted-foreground">
                {format.dateTime(date, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                  timeZone: JAKARTA_TZ,
                })}
              </h2>
              <ul className="divide-y overflow-hidden rounded-lg border bg-card">
                {items.map((entry) => {
                  const timeWib = format.dateTime(entry.publishAt, {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                    timeZone: JAKARTA_TZ,
                  });
                  return (
                    <li key={entry.assetId}>
                      <Link
                        href={`/campaigns/${entry.campaignId}`}
                        className="flex items-center gap-3 px-3.5 py-2.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      >
                        <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-sm border bg-muted">
                          <img
                            src={entry.imageUrl}
                            alt={entry.title}
                            className="size-full object-contain"
                          />
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-medium text-foreground">
                              {entry.title}
                            </span>
                            <Badge variant="default">{tFormats(entry.format)}</Badge>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                            <span>{t("timeWib", { time: timeWib })}</span>
                            <span aria-hidden>·</span>
                            <span className="truncate">{entry.campaignName}</span>
                          </div>
                        </div>
                        <ChevronRightIcon
                          aria-hidden
                          className="size-3.5 shrink-0 text-subtle-foreground"
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
