import { router, Stack, useLocalSearchParams } from "expo-router";
import {
  ArrowLeftRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Trophy,
} from "lucide-react-native";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ErrorState } from "@/components/ErrorState";
import { RatingChart } from "@/components/padel/RatingChart";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { Text } from "@/components/ui/text";
import { useColors } from "@/lib/color-scheme";
import { formatDate } from "@/lib/format";
import {
  differencePerMatch,
  formatLabel,
  getDayRatingChange,
  getRatingPoints,
  monthKey,
  monthLabel,
  ordinal,
  percent,
  pointShare,
  signed,
} from "@/lib/padel";
import { usePadelPlayerProfile } from "@/lib/queries";
import type {
  PadelMatchOutcome,
  PadelPlayerMonthStats,
  PadelPlayerProfile,
  PadelPlayerRelation,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const tabular = { fontVariant: ["tabular-nums" as const] };

export default function PadelPlayerScreen() {
  const { spaceId, playerKey, month } = useLocalSearchParams<{
    spaceId: string;
    playerKey: string;
    month?: string;
  }>();
  const { data, error, isPending, refetch } = usePadelPlayerProfile(
    spaceId,
    playerKey,
  );

  if (isPending) {
    return <Spinner className="flex-1" />;
  }
  if (error || !data) {
    return <ErrorState error={error} onRetry={refetch} />;
  }
  return <Profile spaceId={spaceId} profile={data} initialMonth={month} />;
}

/** Another player in the same space */
const useOpenPlayer = (month?: string | null) => {
  const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
  return (key: string) =>
    router.push({
      pathname: "/padel/spaces/[spaceId]/players/[playerKey]",
      params: month
        ? { spaceId, playerKey: key, month }
        : { spaceId, playerKey: key },
    });
};

const formatDay = (date: Date) =>
  new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);

const changeClass = (change: number) =>
  change > 0
    ? "text-green-700 dark:text-green-400"
    : change < 0
      ? "text-red-700 dark:text-red-400"
      : "text-muted-foreground";

function Profile({
  spaceId,
  profile,
  initialMonth,
}: {
  spaceId: string;
  profile: PadelPlayerProfile;
  initialMonth?: string;
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useColors();
  const { refetch, isRefetching } = usePadelPlayerProfile(spaceId, profile.key);

  const months = useMemo(() => profile.months ?? [], [profile.months]);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(() =>
    initialMonth && months.some((m) => m.month === initialMonth)
      ? initialMonth
      : null,
  );
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);

  useEffect(() => {
    if (
      selectedMonth &&
      !months.some((m) => m.month === selectedMonth)
    ) {
      setSelectedMonth(null);
    }
  }, [months, selectedMonth]);

  const monthIndex = selectedMonth
    ? months.findIndex((m) => m.month === selectedMonth)
    : -1;
  const monthStats = monthIndex >= 0 ? months[monthIndex] : null;
  const activeMonth = monthStats?.month ?? null;
  const active = monthStats ?? profile;

  const activeHistory = useMemo(
    () =>
      activeMonth
        ? profile.history.filter(
            (game) => monthKey(game.createdAt) === activeMonth,
          )
        : profile.history,
    [profile.history, activeMonth],
  );

  const activeMonthLabel = activeMonth ? monthLabel(activeMonth) : null;
  const lastChange = profile.history[0]?.ratingChange ?? 0;
  const day = getDayRatingChange(profile, new Date());

  return (
    <>
      <Stack.Screen
        options={{
          title: profile.name,
          headerRight: () => (
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={`Compare ${profile.name} with another player`}
              onPress={() =>
                router.push({
                  pathname: "/padel/spaces/[spaceId]/compare",
                  params: { spaceId, a: profile.key },
                })
              }
              className="flex-row items-center gap-1.5 active:opacity-50"
            >
              <Icon as={ArrowLeftRight} size={18} />
              <Text className="text-base">Compare</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-8 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={refetch}
            tintColor={colors.mutedForeground}
          />
        }
      >
        {months.length > 0 && (
          <View className="gap-3">
            <View className="flex-row rounded-lg border border-border bg-muted/50 p-0.5">
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: activeMonth === null }}
                onPress={() => setSelectedMonth(null)}
                className={cn(
                  "flex-1 items-center rounded-md py-1.5",
                  activeMonth === null && "bg-background",
                )}
              >
                <Text
                  className={cn(
                    "text-xs font-medium",
                    activeMonth === null
                      ? "text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  All time
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: activeMonth !== null }}
                onPress={() =>
                  setSelectedMonth(activeMonth ?? months[0].month)
                }
                className={cn(
                  "flex-1 items-center rounded-md py-1.5",
                  activeMonth !== null && "bg-background",
                )}
              >
                <Text
                  className={cn(
                    "text-xs font-medium",
                    activeMonth !== null
                      ? "text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  Monthly
                </Text>
              </Pressable>
            </View>

            {monthStats && activeMonthLabel && (
              <View className="flex-row items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  icon={ChevronLeft}
                  accessibilityLabel="Previous month"
                  disabled={monthIndex >= months.length - 1}
                  onPress={() => setSelectedMonth(months[monthIndex + 1].month)}
                />
                <Button
                  variant="outline"
                  icon={CalendarDays}
                  className="h-10 flex-1"
                  accessibilityLabel={`Choose a month, ${activeMonthLabel} is shown`}
                  onPress={() => setIsMonthPickerOpen(true)}
                >
                  {activeMonthLabel}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  icon={ChevronRight}
                  accessibilityLabel="Next month"
                  disabled={monthIndex <= 0}
                  onPress={() => setSelectedMonth(months[monthIndex - 1].month)}
                />
              </View>
            )}
          </View>
        )}

        <View className="items-center gap-1 pt-2">
          <Text className="text-xs text-muted-foreground">Rating</Text>
          <Text className="text-6xl font-semibold leading-[68px]">
            {active.rating}
          </Text>
          {monthStats && activeMonthLabel ? (
            <Text
              className={cn("text-sm", changeClass(monthStats.ratingChange))}
            >
              {signed(monthStats.ratingChange)}{" "}
              <Text className="text-sm text-muted-foreground">
                in {activeMonthLabel}
              </Text>
            </Text>
          ) : (
            <>
              {day && (
                <Text className={cn("text-sm", changeClass(day.change))}>
                  {signed(day.change)}{" "}
                  <Text className="text-sm text-muted-foreground">
                    {day.isToday ? "today" : formatDay(day.day)}
                    {day.games > 1 ? ` · ${day.games} games` : ""}
                  </Text>
                </Text>
              )}
              {day && day.games > 1 && (
                <Text className={cn("text-sm", changeClass(lastChange))}>
                  {signed(lastChange)}{" "}
                  <Text className="text-sm text-muted-foreground">
                    last game
                  </Text>
                </Text>
              )}
            </>
          )}
          <Text className="mt-1 text-sm text-muted-foreground">
            {ordinal(active.ratingRank)} of {active.playerCount}
            {activeMonthLabel ? ` in ${activeMonthLabel}` : ""} · Last played{" "}
            {formatDate(active.lastPlayedAt)}
          </Text>
        </View>

        <View className="flex-row flex-wrap gap-3">
          <StatTile
            label="Games"
            value={String(active.games)}
            detail={`${active.gamesWon} won`}
          />
          <StatTile
            label="Matches"
            value={String(active.matches)}
            detail={`${active.wins} W · ${active.draws} D · ${active.losses} L`}
          />
          <StatTile
            label="Matches won"
            value={percent(active.wins, active.matches)}
          />
          <StatTile
            label="Points won"
            value={pointShare(active)}
            detail={`${differencePerMatch(active)} per match`}
          />
        </View>

        <Section
          title="Rating over time"
          aside={activeMonthLabel ? `In ${activeMonthLabel}` : "After each game"}
        >
          <RatingChart
            key={activeMonth ?? "all"}
            points={getRatingPoints({
              rating: active.rating,
              history: activeHistory,
            })}
          />
        </Section>

        <Section
          title="Form"
          aside={`Last ${active.form.length}, newest first`}
        >
          <View className="flex-row flex-wrap gap-1.5">
            {active.form.map((outcome, index) => (
              <FormBadge
                // biome-ignore lint/suspicious/noArrayIndexKey: matches in order
                key={index}
                outcome={outcome}
              />
            ))}
          </View>
        </Section>

        {(active.bestPartner ||
          active.favouriteOpponent ||
          active.toughestOpponent) && (
          <View className="gap-2">
            {active.bestPartner && (
              <Highlight
                label="Best partner"
                relation={active.bestPartner}
                detail="together"
                month={activeMonth}
              />
            )}
            {active.favouriteOpponent && (
              <Highlight
                label="Favourite opponent"
                relation={active.favouriteOpponent}
                detail="against"
                month={activeMonth}
              />
            )}
            {active.toughestOpponent && (
              <Highlight
                label="Toughest opponent"
                relation={active.toughestOpponent}
                detail="against"
                month={activeMonth}
              />
            )}
          </View>
        )}

        <RelationList
          title="Partners"
          relations={active.partners}
          month={activeMonth}
        />
        <RelationList
          title="Opponents"
          relations={active.opponents}
          month={activeMonth}
        />

        <Section title="Games">
          <View className="overflow-hidden rounded-xl border border-border bg-card">
            {activeHistory.map((game, index) => (
              <Pressable
                key={game.gameId}
                accessibilityRole="button"
                onPress={() =>
                  router.push({
                    pathname: "/padel/[gameId]",
                    params: { gameId: game.gameId },
                  })
                }
                className={cn(
                  "flex-row items-center gap-3 px-4 py-3 active:bg-accent",
                  index > 0 && "border-t border-border",
                )}
              >
                <View className="w-9 items-center">
                  {game.isFinished && game.rank === 1 ? (
                    <Icon as={Trophy} size={20} className="text-amber-500" />
                  ) : (
                    <Text className="text-sm font-semibold">
                      {ordinal(game.rank)}
                    </Text>
                  )}
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-medium" numberOfLines={1}>
                    {game.name}
                  </Text>
                  <Text
                    className="text-xs text-muted-foreground"
                    numberOfLines={1}
                  >
                    {formatDate(game.createdAt)} · {formatLabel(game.format)} ·{" "}
                    {ordinal(game.rank)} of {game.playerCount}
                    {game.isFinished ? "" : " so far"} · {game.total} p
                  </Text>
                </View>
                <Text
                  className={cn("text-sm", changeClass(game.ratingChange))}
                  style={tabular}
                >
                  {signed(game.ratingChange)}
                </Text>
              </Pressable>
            ))}
          </View>
        </Section>
      </ScrollView>

      <PlayedMonthsModal
        visible={isMonthPickerOpen}
        months={months}
        selected={activeMonth}
        onSelect={(next) => {
          setSelectedMonth(next);
          setIsMonthPickerOpen(false);
        }}
        onClose={() => setIsMonthPickerOpen(false)}
      />
    </>
  );
}

function PlayedMonthsModal({
  visible,
  months,
  selected,
  onSelect,
  onClose,
}: {
  visible: boolean;
  months: PadelPlayerMonthStats[];
  selected: string | null;
  onSelect: (month: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable
        accessibilityLabel="Close"
        onPress={onClose}
        className="flex-1 items-center justify-center bg-black/40 px-5"
      >
        <Pressable
          onPress={() => {}}
          className="max-h-96 w-full max-w-sm rounded-2xl border border-border bg-card p-3"
        >
          <Text className="px-2 pb-2 text-sm font-semibold">
            Choose a month
          </Text>
          <ScrollView>
            {months.map((m) => {
              const isSelected = m.month === selected;
              return (
                <Pressable
                  key={m.month}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => onSelect(m.month)}
                  className={cn(
                    "flex-row items-center justify-between rounded-lg px-3 py-2.5",
                    isSelected ? "bg-primary" : "active:bg-accent",
                  )}
                >
                  <Text
                    className={cn(
                      "text-sm",
                      isSelected
                        ? "font-semibold text-primary-foreground"
                        : "text-foreground",
                    )}
                  >
                    {monthLabel(m.month)}
                  </Text>
                  <Text
                    className={cn(
                      "text-xs",
                      isSelected
                        ? "text-primary-foreground/80"
                        : "text-muted-foreground",
                    )}
                    style={tabular}
                  >
                    {m.games} {m.games === 1 ? "game" : "games"}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string;
  children: ReactNode;
}) {
  return (
    <View className="gap-3">
      <View className="flex-row items-baseline justify-between">
        <Text className="font-semibold">{title}</Text>
        {aside && (
          <Text className="text-xs text-muted-foreground">{aside}</Text>
        )}
      </View>
      {children}
    </View>
  );
}

function StatTile({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <View className="min-w-[45%] flex-1 rounded-xl border border-border bg-card px-4 py-3">
      <Text className="text-xs text-muted-foreground">{label}</Text>
      <Text className="mt-0.5 text-2xl font-semibold">{value}</Text>
      {detail && (
        <Text className="mt-0.5 text-xs text-muted-foreground">{detail}</Text>
      )}
    </View>
  );
}

const outcomeStyles: Record<
  PadelMatchOutcome,
  { label: string; box: string; text: string }
> = {
  W: {
    label: "Won",
    box: "bg-green-600 dark:bg-green-500",
    text: "text-white dark:text-green-950",
  },
  D: { label: "Draw", box: "bg-muted", text: "text-muted-foreground" },
  L: {
    label: "Lost",
    box: "bg-red-600 dark:bg-red-500",
    text: "text-white dark:text-red-950",
  },
};

function FormBadge({ outcome }: { outcome: PadelMatchOutcome }) {
  const style = outcomeStyles[outcome];
  return (
    <View
      accessibilityLabel={style.label}
      className={cn(
        "h-8 w-8 items-center justify-center rounded-md",
        style.box,
      )}
    >
      <Text className={cn("text-xs font-semibold", style.text)}>{outcome}</Text>
    </View>
  );
}

function Highlight({
  label,
  relation,
  detail,
  month,
}: {
  label: string;
  relation: PadelPlayerRelation;
  detail: string;
  month: string | null;
}) {
  const openPlayer = useOpenPlayer(month);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => openPlayer(relation.key)}
      className="flex-row items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 active:bg-accent"
    >
      <View className="min-w-0 flex-1">
        <Text className="text-xs text-muted-foreground">{label}</Text>
        <Text className="font-semibold" numberOfLines={1}>
          {relation.name}
        </Text>
        <Text className="text-xs text-muted-foreground">
          {pointShare(relation)} of the points {detail} · {relation.matches}{" "}
          matches
        </Text>
      </View>
      <Icon as={ChevronRight} size={16} className="text-muted-foreground" />
    </Pressable>
  );
}

function RelationList({
  title,
  relations,
  month,
}: {
  title: string;
  relations: PadelPlayerRelation[];
  month: string | null;
}) {
  const openPlayer = useOpenPlayer(month);
  return (
    <Section title={title} aside="Matches · W-D-L · +/- per match">
      {relations.length === 0 ? (
        <Text className="text-sm text-muted-foreground">Nobody yet.</Text>
      ) : (
        <View className="overflow-hidden rounded-xl border border-border bg-card">
          {relations.map((relation, index) => (
            <Pressable
              key={relation.key}
              accessibilityRole="button"
              onPress={() => openPlayer(relation.key)}
              className={cn(
                "flex-row items-center gap-3 px-4 py-2.5 active:bg-accent",
                index > 0 && "border-t border-border",
              )}
            >
              <Text className="flex-1 text-sm font-medium" numberOfLines={1}>
                {relation.name}
              </Text>
              <Text
                className="w-7 text-right text-sm text-muted-foreground"
                style={tabular}
              >
                {relation.matches}
              </Text>
              <Text
                className="w-16 text-right text-sm text-muted-foreground"
                style={tabular}
              >
                {relation.wins}-{relation.draws}-{relation.losses}
              </Text>
              <Text className="w-12 text-right text-sm" style={tabular}>
                {differencePerMatch(relation)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </Section>
  );
}
