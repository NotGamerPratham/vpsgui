import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(92);
// p5.brush draws through WebGL2; the default software renderer in headless Chrome lacks it.
Config.setChromiumOpenGlRenderer('angle');
Config.setCodec('h264');
Config.setCrf(18);
