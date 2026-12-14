import React from 'react';
import { ActivityIndicator, View } from 'react-native';

import AdminDashboard from '@/components/admin/admin-dashboard';
import LoginScreen from '@/components/login-screen';
import ResidentHome from '@/components/resident/resident-home';
import { C } from '@/constants/care-theme';
import { useSession } from '@/lib/session';

export default function Index() {
  const { ready, user } = useSession();

  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg }}>
        <ActivityIndicator size="large" color={C.primary} />
      </View>
    );
  }
  if (!user) return <LoginScreen />;
  if (user.role === 'admin') return <AdminDashboard />;
  return <ResidentHome />;
}
