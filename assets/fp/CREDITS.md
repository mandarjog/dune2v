Terrain and sky imagery comes from desert photographs taken by the project author.

- horizon: mountains cut from a dune panorama
- sky_sunset, sky_overcast: skies from a sunset and an overcast desert photo
- dsand, gravel, dcliff, drock: textures generated from those photos

The title screen images in assets/menu (backdrop.jpg, atreides.jpg, harkonnen.jpg, ordos.jpg) are frames rendered in the game's own tank view. The looping video backdrop.mp4 was rendered there too, frame by frame, with a harvester dressed for the shot and extra spice dust; backdrop.jpg is its first frame.

Other textures from [Poly Haven](https://polyhaven.com), released under CC0.

- ww1strike: gouges, dished plate, punched holes and breaks for battle damage on tanks, shaped procedurally with flaking and grain from ww1wear and ww1mud
- sand: dense_sand
- rock: rock_face_03
- bedrelief: normal and displacement maps of rock_face_03 packed together
- armor: metal_plate_02
- steel: green_metal_rust
- concrete: concrete_wall_008
- panel: concrete_panels
- castwall: concrete_wall_006
- cladding: worn_corrugated_iron
- bldgcast, bldgwear: cast concrete, water runs, flaking and aggregate for buildings seen from the ground, baked from concrete_wall_007, concrete_wall_009, concrete_layers_02, rough_concrete, dirty_concrete, worn_concrete_floor, rusty_metal_02, rusty_metal_03 and rusty_metal_05 with generated pores and streaks
- worm: blended from rock_boulder_cracked and tiger_rock
- ww1, ww1detail: riveted plate and surface detail baked from rusty_metal_04, blue_metal_plate, rusty_painted_metal, weathered_planks and hessian_230
- ww1wear, ww1mud: chipped paint, rust runs, paint relief and caked earth for tanks, baked from rusty_metal_02, rusty_metal_03, rusty_metal_sheet, rust_coarse_01, brown_mud_02 and brown_mud_dry with generated streaks, scratches and spatter

Skies seen from the ground (pano_sunset.jpg, pano_overcast.jpg) are tonemapped and regraded from [Poly Haven](https://polyhaven.com) HDRIs, CC0: [evening_road_01_puresky](https://polyhaven.com/a/evening_road_01_puresky) and [overcast_soil_puresky](https://polyhaven.com/a/overcast_soil_puresky).

Thunderstorm sky seen from the ground (pano_storm.jpg) is tonemapped and regraded from the [Poly Haven](https://polyhaven.com) HDRI [farmland_overcast](https://polyhaven.com/a/farmland_overcast), CC0.

Dust masses inside a sandstorm seen from the ground (haboob_body.jpg) are derived from the [Poly Haven](https://polyhaven.com) HDRIs [mud_road_puresky](https://polyhaven.com/a/mud_road_puresky) and [farmland_overcast](https://polyhaven.com/a/farmland_overcast), CC0. haboob_flow.jpg is generated.

Soldier model (soldier_ww1): ["World War I Soldier" by Mint](https://mint.gg/free-3d-models/world-war-i-soldier), CC0, re-rigged.
Soldier animations: [Mesh2Motion](https://github.com/Mesh2Motion/mesh2motion-app), CC0, retargeted.

The tanks are modelled in code (js/fp/ww1.js).

Command view terrain textures (assets/cmd), also from [Poly Haven](https://polyhaven.com), CC0:

- bed: rock_boulder_cracked
- strata: rocks_ground_06
- scree: rocks_ground_01
- cliff: cliff_side

Ground sounds (assets/fp/ground.m4a). The sand is filtered audio from a clip generated with Grok Imagine. The rest is cut from CC0 recordings on Freesound:

- driving on gravel: [car tire on gravel rear cu](https://freesound.org/s/577504/) by TRP
- thrown gravel: [Gravel Impacts and Falls](https://freesound.org/s/179341/) by lolamadeus
- pebbles striking: [Small Rock and Stone Hits](https://freesound.org/s/179365/) and [Small Rock and Stone Hits 2](https://freesound.org/s/179360/) by lolamadeus

Tank cockpits (cabin_uk, cabin_ger, cabin_usa) were generated with Grok Imagine from photographs of real tank interiors on Wikimedia Commons:

- cabin_uk: [FCM36 interior](https://commons.wikimedia.org/wiki/File:FCM36_interior.jpg) by The shadock, public domain
- cabin_ger: [Stridsvagn m21 Innenansicht Axvall 31.05.00](https://commons.wikimedia.org/wiki/File:Stridsvagn_m21_Innenansicht_Axvall_31.05.00.jpg) by Carsten Krüger Wassen, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), used as reference for a new image
- cabin_usa: [Stuart M3A1 pic-16](https://commons.wikimedia.org/wiki/File:Stuart_M3A1_pic-16.JPG) by Alf van Beem, CC0

Smoke and fire flipbooks (smoke_wisps.jpg, fire_flames.jpg, blast_fire.jpg, plume_smoke.jpg, plume_fire.jpg) are repacked from the [free VFX image sequences](https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks) by Thomas Iché / Unity Technologies, CC0:

- smoke_wisps: WispySmoke03, WispySmoke03b
- fire_flames: SmallFlame01, Flame03-hollow, FireBall04
- blast_fire: Explosion00, Explosion01-light, Explosion01-light-nofire
- gun_flash: muzzle and strike flashes shaped procedurally, with detail from Explosion02
- plume_smoke: billows composed from Explosion01-light-nofire, Explosion00 and Explosion02
- plume_fire: Flame02, SmallFlame01, Flame03-hollow
- dust_field: loose billows of dust composed from Explosion01-light-nofire, Explosion00 and Explosion02
- dust_trail: upright billows of dust seen from the side, composed from the same sequences

Desert scrub (scrub_diff.jpg, scrub_mask.jpg) is baked from [Poly Haven](https://polyhaven.com) models, CC0: searsia_burchellii, searsia_lucida, wild_rooibos_bush and grass_medium_02.

Desert scrub seen from the air (airscrub_diff.jpg, airscrub_mask.jpg) is baked from above and from three sides out of the same [Poly Haven](https://polyhaven.com) models, CC0: searsia_burchellii, searsia_lucida, wild_rooibos_bush and grass_medium_02.

Soldier surfaces (kitcloth_arm.jpg, kitwear_arm.jpg) are baked from [Poly Haven](https://polyhaven.com) textures, CC0: caban, poly_wool_herringbone, fabric_leather_02, brown_leather and walnut_veneer. The cloth folds in kitfold_nor.jpg are generated.

Loose stones (stones_nor.jpg, stones_arm.jpg and the shapes in js/fp/stones.js) are baked from [Poly Haven](https://polyhaven.com) models, CC0: namaqualand_boulder_03, namaqualand_boulder_04, namaqualand_boulder_05, namaqualand_boulder_06, namaqualand_boulders_01, namaqualand_rocks_01 and rock_07.

Blowing sand in wind gusts seen from the ground (gust_sand.jpg) is generated.
Blowing sand in wind gusts seen from the ornithopter (gust_air.jpg) is generated.
