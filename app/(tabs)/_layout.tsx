import { Tabs } from 'expo-router';
import React from 'react';

// One screen decides what to show (login, resident home or admin dashboard),
// so the tab bar is hidden.
export default function TabLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarStyle: { display: 'none' } }}>
      <Tabs.Screen name="index" options={{ title: 'Accueil' }} />
      <Tabs.Screen name="explore" options={{ href: null }} />
    </Tabs>
  );
}
