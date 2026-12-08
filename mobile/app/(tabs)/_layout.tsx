import { Redirect, Tabs } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, StyleSheet, View, type ColorValue } from 'react-native';

import Colors, { AbhedyaColors } from '@/constants/Colors';
import { icon, type SymbolName } from '@/constants/Icons';
import { useColorScheme } from '@/components/useColorScheme';
import { useClientOnlyValue } from '@/components/useClientOnlyValue';
import { EvacuationAlertOverlay } from '@/components/EvacuationAlertOverlay';
import { useAuth } from '@/hooks/useAuth';
import { useCitizen } from '@/hooks/useCitizen';
import { registrationRedirect } from '@/hooks/useRegistrationGate';

function TabIcon({ name, color }: { name: SymbolName; color: ColorValue }) {
  return <SymbolView name={name} tintColor={color} size={26} />;
}

export default function TabLayout() {
  const colorScheme = useColorScheme();
  const { user, isRestoringSession } = useAuth();
  const { unseenAlertCount } = useCitizen();
  // Disable the static render of the header on web to prevent
  // a hydration error in React Navigation.
  const headerShown = useClientOnlyValue(false, false);

  if (isRestoringSession) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={AbhedyaColors.textOnDark} size="large" />
      </View>
    );
  }

  const redirect = registrationRedirect(user);
  if (redirect) {
    return <Redirect href={redirect} />;
  }

  return (
    <View style={styles.root}>
      <Tabs
        screenOptions={{
          tabBarActiveTintColor: Colors[colorScheme].tabIconSelected,
          tabBarInactiveTintColor: Colors[colorScheme].tabIconDefault,
          tabBarStyle: {
            backgroundColor: Colors[colorScheme].background,
            borderTopWidth: 1,
            borderTopColor: colorScheme === 'dark' ? '#1E293B' : '#E2E8F0',
          },
          tabBarLabelStyle: {
            fontSize: 11,
            fontWeight: '500',
            marginBottom: 2,
          },
          headerShown,
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Home',
            tabBarIcon: ({ color }) => <TabIcon name={icon('house.fill', 'home', 'home')} color={color} />,
          }}
        />
        <Tabs.Screen
          name="safety"
          options={{
            title: 'Safety',
            tabBarIcon: ({ color }) => (
              <TabIcon name={icon('checkmark.shield.fill', 'verified_user', 'verified_user')} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="family"
          options={{
            title: 'Family',
            tabBarIcon: ({ color }) => <TabIcon name={icon('person.2.fill', 'group', 'group')} color={color} />,
          }}
        />
        <Tabs.Screen
          name="alerts"
          options={{
            title: 'Alerts',
            tabBarBadge: unseenAlertCount > 0 ? unseenAlertCount : undefined,
            tabBarIcon: ({ color }) => (
              <TabIcon name={icon('bell.badge.fill', 'notifications_active', 'notifications_active')} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: 'Profile',
            tabBarIcon: ({ color }) => (
              <TabIcon name={icon('person.circle.fill', 'account_circle', 'account_circle')} color={color} />
            ),
          }}
        />
      </Tabs>
      <EvacuationAlertOverlay />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AbhedyaColors.primaryNavy,
  },
});
