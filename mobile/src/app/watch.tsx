import { Watch } from "lucide-react-native";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ErrorState } from "@/components/ErrorState";
import { FormScrollView } from "@/components/FormScrollView";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Text } from "@/components/ui/text";
import { formatDate } from "@/lib/format";
import { useLinkWatch, useUnlinkWatch, useWatches } from "@/lib/queries";
import type { LinkedWatch } from "@/lib/types";

const CODE_LENGTH = 6;

/** Links a Garmin watch by the code it shows, and unlinks it again */
export default function WatchScreen() {
  const insets = useSafeAreaInsets();
  const { data: watches, error, isPending, refetch } = useWatches();
  const linkWatch = useLinkWatch();
  const unlinkWatch = useUnlinkWatch();
  const [code, setCode] = useState("");

  if (isPending) {
    return <Spinner className="flex-1" />;
  }
  if (!watches) {
    return <ErrorState error={error} onRetry={refetch} />;
  }

  const link = () => {
    if (code.length !== CODE_LENGTH) return;
    linkWatch.mutate(code, { onSuccess: () => setCode("") });
  };

  const confirmUnlink = (watch: LinkedWatch) =>
    Alert.alert(
      "Unlink the watch?",
      "It stops showing your buses, trips and padel games until it's linked again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unlink",
          style: "destructive",
          onPress: () => unlinkWatch.mutate(watch.id),
        },
      ],
    );

  return (
    <FormScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-6 p-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <Text className="text-sm text-muted-foreground">
        With the Bragster app on your Garmin, you see the next buses from your
        pinned stops, follow your trip and keep the score at padel from your
        wrist.
      </Text>

      {watches.map((watch) => (
        <View
          key={watch.id}
          className="flex-row items-center gap-3 rounded-xl border border-border bg-card p-4"
        >
          <Icon as={Watch} size={18} />
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-medium">Garmin watch</Text>
            {watch.linkedAt && (
              <Text className="mt-0.5 text-xs text-muted-foreground">
                Linked {formatDate(watch.linkedAt)}
              </Text>
            )}
          </View>
          <Button
            variant="outline"
            size="sm"
            disabled={unlinkWatch.isPending}
            onPress={() => confirmUnlink(watch)}
          >
            Unlink
          </Button>
        </View>
      ))}

      <View className="gap-3">
        <Text className="text-sm font-semibold">
          {watches.length > 0 ? "Link another watch" : "Link your watch"}
        </Text>
        <Text className="text-sm text-muted-foreground">
          Open Bragster on the watch and enter the code it shows.
        </Text>
        <Input
          value={code}
          onChangeText={(text) => setCode(text.replace(/\D/g, ""))}
          placeholder="123456"
          keyboardType="number-pad"
          maxLength={CODE_LENGTH}
          accessibilityLabel="Code on the watch"
          onSubmitEditing={link}
        />
        <Button
          size="lg"
          disabled={code.length !== CODE_LENGTH}
          isLoading={linkWatch.isPending}
          onPress={link}
        >
          Link watch
        </Button>
      </View>
    </FormScrollView>
  );
}
