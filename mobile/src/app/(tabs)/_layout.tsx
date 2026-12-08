import * as Haptics from "expo-haptics";
import { Tabs } from "expo-router";
import {
  Bus,
  House,
  Newspaper,
  Receipt,
  UserRound,
  Volleyball,
} from "lucide-react-native";
import { useColors } from "@/lib/color-scheme";

// The website's navbar links become tabs
export default function TabLayout() {
  const { colors } = useColors();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.foreground,
        tabBarInactiveTintColor: colors.mutedForeground,
        tabBarStyle: {
          backgroundColor: colors.background,
          borderTopColor: colors.border,
        },
      }}
      screenListeners={{
        tabPress: () => void Haptics.selectionAsync(),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: ({ color, size }) => <House color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="receipts"
        options={{
          title: "Receipts",
          tabBarIcon: ({ color, size }) => <Receipt color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="padel"
        options={{
          title: "Padel",
          tabBarIcon: ({ color, size }) => <Volleyball color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="bus"
        options={{
          title: "Bus",
          tabBarIcon: ({ color, size }) => <Bus color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="vg"
        options={{
          href: null,
          title: "VG",
          tabBarIcon: ({ color, size }) => <Newspaper color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color, size }) => <UserRound color={color} size={size} />,
        }}
      />
    </Tabs>
  );
}
