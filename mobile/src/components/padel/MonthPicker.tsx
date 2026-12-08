import * as Haptics from "expo-haptics";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * A year-and-months grid to pick a calendar month between `firstMonth` and
 * `maxMonth`. Months with games are bold with a dot under them.
 */
export function MonthPicker({
  visible,
  selected,
  firstMonth,
  maxMonth,
  thisMonth,
  gameMonths,
  onSelect,
  onClose,
}: {
  visible: boolean;
  selected: string;
  firstMonth: string;
  maxMonth: string;
  thisMonth: string;
  gameMonths: string[];
  onSelect: (month: string) => void;
  onClose: () => void;
}) {
  const firstYear = Number(firstMonth.slice(0, 4));
  const maxYear = Number(maxMonth.slice(0, 4));
  const [year, setYear] = useState(() => Number(selected.slice(0, 4)));

  useEffect(() => {
    if (visible) setYear(Number(selected.slice(0, 4)));
  }, [visible, selected]);

  const canGoBack = year > firstYear;
  const canGoForward = year < maxYear;
  const gameMonthSet = new Set(gameMonths);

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
          className="w-full max-w-sm rounded-2xl border border-border bg-card p-4"
        >
          <View className="mb-3 flex-row items-center justify-between">
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Previous year"
              disabled={!canGoBack}
              onPress={() => setYear((y) => y - 1)}
              className={cn(
                "rounded-lg p-1.5 active:bg-accent",
                !canGoBack && "opacity-30",
              )}
            >
              <Icon as={ChevronLeft} size={20} />
            </Pressable>
            <Text
              className="text-base font-semibold"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {year}
            </Text>
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Next year"
              disabled={!canGoForward}
              onPress={() => setYear((y) => y + 1)}
              className={cn(
                "rounded-lg p-1.5 active:bg-accent",
                !canGoForward && "opacity-30",
              )}
            >
              <Icon as={ChevronRight} size={20} />
            </Pressable>
          </View>

          <View className="flex-row flex-wrap">
            {MONTH_NAMES.map((label, index) => {
              const key = `${year}-${String(index + 1).padStart(2, "0")}`;
              const isSelected = key === selected;
              const isPlayed = gameMonthSet.has(key);
              const isEnabled = key >= firstMonth && key <= maxMonth;
              return (
                <View key={key} className="w-1/3 p-1">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${label} ${year}${isPlayed ? ", games played" : ""}`}
                    accessibilityState={{
                      selected: isSelected,
                      disabled: !isEnabled,
                    }}
                    disabled={!isEnabled}
                    onPress={() => {
                      Haptics.selectionAsync();
                      onSelect(key);
                    }}
                    className={cn(
                      "items-center justify-center rounded-lg py-2.5",
                      isSelected
                        ? "bg-primary"
                        : key === thisMonth
                          ? "border border-border active:bg-accent"
                          : "active:bg-accent",
                      !isEnabled && "opacity-30",
                    )}
                  >
                    <Text
                      className={cn(
                        "text-sm",
                        isSelected
                          ? "text-primary-foreground"
                          : isPlayed
                            ? "text-foreground"
                            : "text-muted-foreground",
                        isPlayed && "font-bold",
                      )}
                    >
                      {label}
                    </Text>
                    <View
                      className={cn(
                        "mt-0.5 h-1 w-1 rounded-full",
                        !isPlayed
                          ? "bg-transparent"
                          : isSelected
                            ? "bg-primary-foreground"
                            : "bg-primary",
                      )}
                    />
                  </Pressable>
                </View>
              );
            })}
          </View>

          <View className="mt-3 flex-row items-center justify-between border-t border-border pt-3">
            <View className="flex-row items-center gap-1.5">
              <View className="h-1.5 w-1.5 rounded-full bg-primary" />
              <Text className="text-xs text-muted-foreground">
                Months with games
              </Text>
            </View>
            <Button
              variant="ghost"
              size="sm"
              disabled={selected === thisMonth || thisMonth < firstMonth}
              onPress={() => onSelect(thisMonth)}
            >
              This month
            </Button>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
