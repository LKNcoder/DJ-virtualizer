import { getPhoneSenderParams } from './tracking/DualCameraBridge.js';

const phoneParams = getPhoneSenderParams();
if (phoneParams) {
  // Lightweight phone-only camera sender: never loads Three.js or ML on the Galaxy J3/J7!
  import('./tracking/DualCameraBridge.js').then(({ launchPhoneSenderUI }) => {
    launchPhoneSenderUI(phoneParams);
  });
} else {
  // Full Desktop DJ Virtualizer 3D Studio
  import('./main.js');
}
