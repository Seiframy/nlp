# 3D garment and tracking models

| File | Based on | License |
| --- | --- | --- |
| `hoodie`, `bomber`, `shirt`, `vest` | "UnderRated Hoodie" by UnderRated | CC BY 4.0, credit required |
| `tee` | MakeHuman `male_casualsuit06` | CC0 |
| `jacket` | MakeHuman `male_casualsuit05` | CC0 |
| `blazer` | MakeHuman community `toigo_male_suit_3` | CC0 |
| `dress` | MakeHuman community `camisole_dress_with_full_skirt` | CC0 |

- Credit for the hoodie, bomber, shirt and vest: based on "UnderRated Hoodie" (https://sketchfab.com/3d-models/underrated-hoodie-9b898f0b2be344cfa07ba6b3a83708b4) by UnderRated (https://sketchfab.com/underratedhoodie), licensed under CC BY 4.0 (http://creativecommons.org/licenses/by/4.0/). Refitted, sewn, smoothed, cut and recolored, with the prints and label removed. The lowered hood, collar, cuffs, placket, bindings, zip and pockets are our own. The app shows this credit next to the sizes.
- The hidden body shape comes from MakeHuman (CC0). The clothes were taken from https://github.com/lohanidamodar/makehuman-threejs.
- `../models/holistic_landmarker.task` is built from the pose, face and hand networks in Google's MediaPipe package (Apache 2.0). The face output repeats ten points to fill the unused iris slots.
- `../models/selfie_multiclass_256x256.tflite` is Google's MediaPipe multiclass selfie segmentation model (Apache 2.0). It separates hair, face, skin and clothes. Google publishes it at https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite. This copy came from https://github.com/cvtsh248/passporttool.
