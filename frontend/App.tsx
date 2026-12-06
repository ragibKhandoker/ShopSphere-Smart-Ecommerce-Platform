import React from 'react';
import {StatusBar} from 'expo-status-bar';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import HomeScreen from './src/screens/HomeScreen';

function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      {/* White status bar icons on the purple header */}
      <StatusBar style="light" />
      <HomeScreen />
    </SafeAreaProvider>
  );
}

export default App;
