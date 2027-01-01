import { registerRootComponent } from 'expo';

// The background sync task must be defined when the app starts: the phone may start the app only to run it.
import './src/offline/background';
// The same for the automatic Google Drive copy of the phone-only shop (ADR 0027).
import './src/phoneOnly/shop/driveTask';
// And for internet sync between a shop's phones (ADR 0031).
import './src/phoneOnly/shop/phones/internetSyncTask';
import { watchNetwork } from './src/offline/network';
import App from './App';

watchNetwork();

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
