
/* FLEET CUSTOMIZER MODULE INLINED */
/**
 * 🚀 STARFIELD FLEET CUSTOMIZER & QUANTUM WARP TRAIL ENGINE
 * ============================================================================
 * Origami Fleet Cosmetic Hangar & Dynamic Trail Shaders for Starfield.
 * 
 * 1. Fleet Origami Hangar Customizer (FleetCustomizer):
 *    - Hotkey: Press 'H' or click HUD Hangar button [ 🚀 舰队折纸坞 ].
 *    - Frosted glass modal with 3D Turntable Preview (crease shadows, foil highlights).
 *    - 4 Procedural Folded Paper Hulls:
 *      0: 千纸鹤 (Paper Crane - Classic balanced origami flagship)
 *      1: 疾风镖 (Aero Dart - Sleek supersonic folding arrow with needle fuselage)
 *      2: 星灵刃 (Protoss Blade - Geometric angular interceptor with floating ring fins)
 *      3: 虚空蛾 (Void Moth - Biomorphic multi-tier layered folding wings)
 *    - 4 Dynamic Quantum Warp Ribbon Trails:
 *      0: 宣纸星尘 (Paper Starlight - Warm amber gold dust embers)
 *      1: 离子幽蓝 (Ion Azure - Cyan electric plasma ribbon)
 *      2: 虚空幻紫 (Void Amethyst - Deep violet quantum vortex particles)
 *      3: 暮光红绡 (Twilight Crimson - Fiery solar flare ribbons)
 *    - Persistence: Stored in localStorage['starfield_fleet_custom_v1'].
 * 
 * 2. High-Performance Canvas 2D Mesh Rendering:
 *    - Seamlessly replaces/hooks drawFleet(), drawShard(), and drawCraftShadows().
 *    - Zero extra performance overhead (60 FPS maintained).
 *    - Dynamic trail emitters stretch dynamically with WarpDrive speed (1.0c, 5.0c, 15.0c).
 * ============================================================================
 */

(function (root) {
  'use strict';

  const STORAGE_KEY = 'starfield_fleet_custom_v1';

  // ==========================================================================
  // 1. DATA DEFINITIONS: 4 HULLS & 4 TRAILS
  // ==========================================================================

  const HULL_DEFS = [
    {
      id: 0,
      name: '千纸鹤',
      en: 'Paper Crane',
      tag: '经典旗舰 · 平衡折纸',
      desc: '源自古老东方星域的经典折纸旗舰。流畅修长的颈喙与大倾角振翼，在太阳风中展现无可挑剔的对称与优雅。',
      stats: { speed: 82, agility: 88, foldLayers: 14, warpSync: 90 },
      getVertices(flap, time) {
        return {
          nose: [0, 2, 34],
          crown: [0, 6, 26],
          neckBase: [0, 4, 14],
          spineTop: [0, 6, 4],
          spineBack: [0, 4, -13],
          tail: [0, 6, -30],
          tailRoot: [0, 0, -22],
          wrl: [-9, 2, 4],
          wrr: [9, 2, 4],
          fl: [-21, flap * 7, -5],
          fr: [21, flap * 7, -5],
          wtl: [-36, flap * 8, -14],
          wtr: [36, flap * 8, -14],
          belly: [0, -5, 3],
          keelF: [0, -3, 15],
          keelB: [0, -3, -11],
          finl: [-5, 8, -22],
          finr: [5, 8, -22],
          hl: [-13, 0, -19],
          hr: [13, 0, -19]
        };
      },
      faces: [
        { pts: ['nose', 'crown', 'neckBase'], type: 'base' },
        { pts: ['crown', 'neckBase', 'wrl'], type: 'fold' },
        { pts: ['crown', 'wrr', 'neckBase'], type: 'fold' },
        { pts: ['neckBase', 'spineTop', 'wrl'], type: 'base' },
        { pts: ['neckBase', 'wrr', 'spineTop'], type: 'shade' },
        { pts: ['spineTop', 'spineBack', 'wrl'], type: 'fold' },
        { pts: ['spineTop', 'wrr', 'spineBack'], type: 'fold' },
        { pts: ['wrl', 'spineTop', 'fl'], type: 'base' },
        { pts: ['fl', 'spineTop', 'wtl'], type: 'edge' },
        { pts: ['wtl', 'spineBack', 'fl'], type: 'edge' },
        { pts: ['wrr', 'fr', 'spineTop'], type: 'shade' },
        { pts: ['fr', 'wtr', 'spineTop'], type: 'edge' },
        { pts: ['wtr', 'spineBack', 'fr'], type: 'edge' },
        { pts: ['spineBack', 'finl', 'tail'], type: 'fold' },
        { pts: ['spineBack', 'tail', 'finr'], type: 'base' },
        { pts: ['tail', 'hl', 'finl'], type: 'edge' },
        { pts: ['tail', 'finr', 'hr'], type: 'edge' },
        { pts: ['keelF', 'belly', 'wrl'], type: 'shade' },
        { pts: ['keelF', 'wrr', 'belly'], type: 'shade' },
        { pts: ['belly', 'keelB', 'wrl'], type: 'shade' },
        { pts: ['belly', 'wrr', 'keelB'], type: 'shade' },
        { pts: ['belly', 'hl', 'keelB'], type: 'edge' },
        { pts: ['belly', 'keelB', 'hr'], type: 'edge' },
        { pts: ['nose', 'keelF', 'wrl'], type: 'shade' },
        { pts: ['nose', 'wrr', 'keelF'], type: 'shade' }
      ],
      creases: [
        ['nose', 'crown'], ['crown', 'neckBase'], ['neckBase', 'spineTop'],
        ['spineTop', 'spineBack'], ['spineBack', 'tail'],
        ['wrl', 'fl'], ['fl', 'wtl'], ['wrr', 'fr'], ['fr', 'wtr'],
        ['spineBack', 'finl'], ['spineBack', 'finr']
      ],
      shadowShape: [[0,0,32], [-7,0,4], [-36,0,-14], [-13,0,-11], [-6,0,-26], [0,0,-22], [6,0,-26], [13,0,-11], [36,0,-14], [7,0,4]],
      exhausts: [
        { pos: [0, 4, -28], weight: 1.0 },
        { pos: [-12, 0, -18], weight: 0.6 },
        { pos: [12, 0, -18], weight: 0.6 }
      ]
    },

    {
      id: 1,
      name: '疾风镖',
      en: 'Aero Dart',
      tag: '超音速 · 极速破空',
      desc: '以针状机身与下垂式三角翼构筑的超音速折叠纸镖。极小的迎风面积让其在曲速巡航中斩断星尘阻力。',
      stats: { speed: 98, agility: 75, foldLayers: 12, warpSync: 96 },
      getVertices(flap, time) {
        const microFlutter = Math.sin(time * 8.5) * 0.22;
        return {
          nose: [0, 0, 46],
          canardRoot: [0, 1.8, 26],
          canardL: [-9, 0.5, 20],
          canardR: [9, 0.5, 20],
          shoulderL: [-7, 1.2, 10],
          shoulderR: [7, 1.2, 10],
          canopyPeak: [0, 4.8, 8],
          spineMid: [0, 3.6, -4],
          spineAft: [0, 2.8, -18],
          wingTipL: [-32, -0.8 + flap * 2 + microFlutter, -22],
          wingTipR: [32, -0.8 + flap * 2 + microFlutter, -22],
          wingletL: [-34, -5.5 + flap * 2, -26],
          wingletR: [34, -5.5 + flap * 2, -26],
          finRootL: [-3.5, 2, -18],
          finRootR: [3.5, 2, -18],
          finTopL: [-5.5, 9, -24],
          finTopR: [5.5, 9, -24],
          keelNose: [0, -2, 34],
          keelBelly: [0, -4.5, 6],
          keelAft: [0, -2.5, -16],
          exhaustL: [-4.5, 0.2, -28],
          exhaustR: [4.5, 0.2, -28],
          centerNozzle: [0, 1.2, -30]
        };
      },
      faces: [
        { pts: ['nose', 'canardRoot', 'canardL'], type: 'base' },
        { pts: ['nose', 'canardR', 'canardRoot'], type: 'shade' },
        { pts: ['nose', 'canardL', 'keelNose'], type: 'shade' },
        { pts: ['nose', 'keelNose', 'canardR'], type: 'shade' },
        { pts: ['canardRoot', 'canopyPeak', 'shoulderL'], type: 'base' },
        { pts: ['canardRoot', 'shoulderR', 'canopyPeak'], type: 'shade' },
        { pts: ['canardRoot', 'shoulderL', 'canardL'], type: 'fold' },
        { pts: ['canardRoot', 'canardR', 'shoulderR'], type: 'fold' },
        { pts: ['canopyPeak', 'spineMid', 'shoulderL'], type: 'base' },
        { pts: ['canopyPeak', 'shoulderR', 'spineMid'], type: 'shade' },
        { pts: ['spineMid', 'spineAft', 'shoulderL'], type: 'fold' },
        { pts: ['spineMid', 'shoulderR', 'spineAft'], type: 'fold' },
        { pts: ['shoulderL', 'spineAft', 'wingTipL'], type: 'edge' },
        { pts: ['shoulderR', 'wingTipR', 'spineAft'], type: 'edge' },
        { pts: ['wingTipL', 'spineAft', 'wingletL'], type: 'edge' },
        { pts: ['wingTipR', 'wingletR', 'spineAft'], type: 'edge' },
        { pts: ['finRootL', 'finTopL', 'spineAft'], type: 'fold' },
        { pts: ['finRootL', 'exhaustL', 'finTopL'], type: 'edge' },
        { pts: ['finRootR', 'spineAft', 'finTopR'], type: 'fold' },
        { pts: ['finRootR', 'finTopR', 'exhaustR'], type: 'edge' },
        { pts: ['keelNose', 'keelBelly', 'shoulderL'], type: 'shade' },
        { pts: ['keelNose', 'shoulderR', 'keelBelly'], type: 'shade' },
        { pts: ['keelBelly', 'keelAft', 'wingTipL'], type: 'shade' },
        { pts: ['keelBelly', 'wingTipR', 'keelAft'], type: 'shade' },
        { pts: ['keelAft', 'exhaustL', 'centerNozzle'], type: 'edge' },
        { pts: ['keelAft', 'centerNozzle', 'exhaustR'], type: 'edge' }
      ],
      creases: [
        ['nose', 'canardRoot'], ['canardRoot', 'canopyPeak'], ['canopyPeak', 'spineAft'],
        ['spineAft', 'centerNozzle'], ['shoulderL', 'wingTipL'], ['shoulderR', 'wingTipR'],
        ['wingTipL', 'wingletL'], ['wingTipR', 'wingletR'],
        ['finRootL', 'finTopL'], ['finRootR', 'finTopR']
      ],
      shadowShape: [[0,0,46], [-9,0,20], [-7,0,10], [-34,0,-26], [-4.5,0,-28], [0,0,-30], [4.5,0,-28], [34,0,-26], [7,0,10], [9,0,20]],
      exhausts: [
        { pos: [-4.5, 0.2, -28], weight: 0.8 },
        { pos: [4.5, 0.2, -28], weight: 0.8 },
        { pos: [0, 1.2, -30], weight: 1.0 }
      ]
    },

    {
      id: 2,
      name: '星灵刃',
      en: 'Protoss Blade',
      tag: '几何截击 · 悬浮环翼',
      desc: '具有前掠新月双刃与悬浮晶格环翼的高维截击机。几何棱镜折纸结构能有效汇聚量子光子流。',
      stats: { speed: 92, agility: 96, foldLayers: 16, warpSync: 93 },
      getVertices(flap, time) {
        const hover = Math.sin(time * 3.2) * 1.6;
        return {
          bladeFangL: [-14, 1.2, 38],
          bladeFangR: [14, 1.2, 38],
          bladeMidL: [-22, 1.5, 24],
          bladeMidR: [22, 1.5, 24],
          bladeOuterL: [-36, 1.8 + flap * 2, 8],
          bladeOuterR: [36, 1.8 + flap * 2, 8],
          bladeNotchL: [-5, 0.6, 18],
          bladeNotchR: [5, 0.6, 18],
          voidCenter: [0, 0.8, 14],
          coreApex: [0, 6.8, 0],
          coreBottom: [0, -5.2, 0],
          coreLeft: [-12, 1.0, -2],
          coreRight: [12, 1.0, -2],
          wingJointL: [-18, 0.5, -14],
          wingJointR: [18, 0.5, -14],
          tailChevron: [0, 3.2, -26],
          tailBottom: [0, -2.2, -22],
          finTopL: [-16, 10.5 + hover, -8],
          finTopR: [16, 10.5 + hover, -8],
          finBotL: [-16, -7.5 + hover, -8],
          finBotR: [16, -7.5 + hover, -8],
          finBackL: [-19, 1.5 + hover, -16],
          finBackR: [19, 1.5 + hover, -16],
          finFrontL: [-13, 1.5 + hover, 0],
          finFrontR: [13, 1.5 + hover, 0]
        };
      },
      faces: [
        { pts: ['bladeFangL', 'bladeMidL', 'bladeNotchL'], type: 'base' },
        { pts: ['bladeMidL', 'bladeOuterL', 'coreLeft'], type: 'edge' },
        { pts: ['bladeNotchL', 'bladeMidL', 'coreLeft'], type: 'fold' },
        { pts: ['bladeFangR', 'bladeNotchR', 'bladeMidR'], type: 'shade' },
        { pts: ['bladeMidR', 'coreRight', 'bladeOuterR'], type: 'edge' },
        { pts: ['bladeNotchR', 'coreRight', 'bladeMidR'], type: 'fold' },
        { pts: ['coreApex', 'coreLeft', 'bladeNotchL'], type: 'base' },
        { pts: ['coreApex', 'bladeNotchR', 'coreRight'], type: 'shade' },
        { pts: ['coreApex', 'bladeNotchL', 'voidCenter'], type: 'fold' },
        { pts: ['coreApex', 'voidCenter', 'bladeNotchR'], type: 'fold' },
        { pts: ['coreApex', 'wingJointL', 'coreLeft'], type: 'fold' },
        { pts: ['coreApex', 'coreRight', 'wingJointR'], type: 'fold' },
        { pts: ['coreApex', 'tailChevron', 'wingJointL'], type: 'edge' },
        { pts: ['coreApex', 'wingJointR', 'tailChevron'], type: 'edge' },
        { pts: ['bladeOuterL', 'wingJointL', 'coreLeft'], type: 'edge' },
        { pts: ['bladeOuterR', 'coreRight', 'wingJointR'], type: 'edge' },
        { pts: ['finTopL', 'finFrontL', 'finBackL'], type: 'fold' },
        { pts: ['finBotL', 'finBackL', 'finFrontL'], type: 'edge' },
        { pts: ['finTopR', 'finBackR', 'finFrontR'], type: 'fold' },
        { pts: ['finBotR', 'finFrontR', 'finBackR'], type: 'edge' },
        { pts: ['coreBottom', 'bladeNotchL', 'bladeFangL'], type: 'shade' },
        { pts: ['coreBottom', 'bladeFangR', 'bladeNotchR'], type: 'shade' },
        { pts: ['coreBottom', 'coreLeft', 'bladeNotchL'], type: 'shade' },
        { pts: ['coreBottom', 'bladeNotchR', 'coreRight'], type: 'shade' },
        { pts: ['coreBottom', 'wingJointL', 'coreLeft'], type: 'shade' },
        { pts: ['coreBottom', 'coreRight', 'wingJointR'], type: 'shade' },
        { pts: ['coreBottom', 'tailBottom', 'wingJointL'], type: 'shade' },
        { pts: ['coreBottom', 'wingJointR', 'tailBottom'], type: 'shade' }
      ],
      creases: [
        ['bladeFangL', 'bladeOuterL'], ['bladeFangR', 'bladeOuterR'],
        ['coreApex', 'tailChevron'], ['coreApex', 'voidCenter'],
        ['finTopL', 'finBackL'], ['finTopR', 'finBackR'],
        ['coreApex', 'coreLeft'], ['coreApex', 'coreRight']
      ],
      shadowShape: [[-14,0,38], [-36,0,8], [-18,0,-14], [0,0,-26], [18,0,-14], [36,0,8], [14,0,38], [5,0,18], [0,0,14], [-5,0,18]],
      exhausts: [
        { pos: [0, 3.2, -26], weight: 1.0 },
        { pos: [-18, 0.5, -14], weight: 0.7 },
        { pos: [18, 0.5, -14], weight: 0.7 }
      ]
    },

    {
      id: 3,
      name: '虚空蛾',
      en: 'Void Moth',
      tag: '生物层叠 · 多阶天翼',
      desc: '具备双阶层叠振翅与微曲触角的深空生物质折纸蛾。在事件视界边缘散发出幽邃微光，宛如宇宙的梦境守护者。',
      stats: { speed: 85, agility: 94, foldLayers: 18, warpSync: 98 },
      getVertices(flap, time) {
        const flap1 = Math.sin(time * 3.8) * 0.75 + Math.sin(time * 0.7) * 0.15;
        const flap2 = Math.sin(time * 3.8 - 0.45) * 0.65;
        return {
          antennaL: [-8, 5.2, 34],
          antennaR: [8, 5.2, 34],
          antennaMidL: [-4, 3.5, 28],
          antennaMidR: [4, 3.5, 28],
          head: [0, 1.8, 24],
          thorax: [0, 5.4, 10],
          abdomenMid: [0, 3.8, -6],
          tailStinger: [0, -0.6, -26],
          forewingRootL: [-6, 2.2, 8],
          forewingRootR: [6, 2.2, 8],
          forewingMidL: [-24, flap1 * 7, 7],
          forewingMidR: [24, flap1 * 7, 7],
          forewingTipL: [-40, flap1 * 9.5, -1],
          forewingTipR: [40, flap1 * 9.5, -1],
          forewingAftL: [-28, flap1 * 6, -10],
          forewingAftR: [28, flap1 * 6, -10],
          hindwingRootL: [-5, 0.8, -8],
          hindwingRootR: [5, 0.8, -8],
          hindwingRibL: [-22, flap2 * 5, -18],
          hindwingRibR: [22, flap2 * 5, -18],
          hindwingStreamerL: [-16, flap2 * 4, -36],
          hindwingStreamerR: [16, flap2 * 4, -36],
          bellyThorax: [0, -4.8, 7],
          bellyAbdomen: [0, -3.8, -8]
        };
      },
      faces: [
        { pts: ['head', 'antennaMidL', 'antennaL'], type: 'edge' },
        { pts: ['head', 'antennaR', 'antennaMidR'], type: 'edge' },
        { pts: ['head', 'thorax', 'forewingRootL'], type: 'base' },
        { pts: ['head', 'forewingRootR', 'thorax'], type: 'shade' },
        { pts: ['thorax', 'abdomenMid', 'forewingRootL'], type: 'fold' },
        { pts: ['thorax', 'forewingRootR', 'abdomenMid'], type: 'fold' },
        { pts: ['abdomenMid', 'tailStinger', 'hindwingRootL'], type: 'shade' },
        { pts: ['abdomenMid', 'hindwingRootR', 'tailStinger'], type: 'shade' },
        { pts: ['forewingRootL', 'forewingMidL', 'thorax'], type: 'base' },
        { pts: ['thorax', 'forewingMidL', 'abdomenMid'], type: 'fold' },
        { pts: ['forewingMidL', 'forewingTipL', 'forewingAftL'], type: 'edge' },
        { pts: ['forewingMidL', 'forewingAftL', 'abdomenMid'], type: 'edge' },
        { pts: ['forewingRootR', 'thorax', 'forewingMidR'], type: 'shade' },
        { pts: ['thorax', 'abdomenMid', 'forewingMidR'], type: 'fold' },
        { pts: ['forewingMidR', 'forewingAftR', 'forewingTipR'], type: 'edge' },
        { pts: ['forewingMidR', 'abdomenMid', 'forewingAftR'], type: 'edge' },
        { pts: ['hindwingRootL', 'hindwingRibL', 'abdomenMid'], type: 'fold' },
        { pts: ['hindwingRibL', 'hindwingStreamerL', 'tailStinger'], type: 'edge' },
        { pts: ['abdomenMid', 'hindwingRibL', 'tailStinger'], type: 'edge' },
        { pts: ['hindwingRootR', 'abdomenMid', 'hindwingRibR'], type: 'fold' },
        { pts: ['hindwingRibR', 'tailStinger', 'hindwingStreamerR'], type: 'edge' },
        { pts: ['abdomenMid', 'tailStinger', 'hindwingRibR'], type: 'edge' },
        { pts: ['head', 'bellyThorax', 'forewingRootL'], type: 'shade' },
        { pts: ['head', 'forewingRootR', 'bellyThorax'], type: 'shade' },
        { pts: ['bellyThorax', 'bellyAbdomen', 'hindwingRootL'], type: 'shade' },
        { pts: ['bellyThorax', 'hindwingRootR', 'bellyAbdomen'], type: 'shade' },
        { pts: ['bellyAbdomen', 'tailStinger', 'hindwingRootL'], type: 'shade' },
        { pts: ['bellyAbdomen', 'hindwingRootR', 'tailStinger'], type: 'shade' }
      ],
      creases: [
        ['head', 'thorax'], ['thorax', 'abdomenMid'], ['abdomenMid', 'tailStinger'],
        ['forewingRootL', 'forewingTipL'], ['forewingRootR', 'forewingTipR'],
        ['forewingMidL', 'forewingAftL'], ['forewingMidR', 'forewingAftR'],
        ['hindwingRootL', 'hindwingStreamerL'], ['hindwingRootR', 'hindwingStreamerR']
      ],
      shadowShape: [[0,0,24], [-6,0,8], [-40,0,-1], [-28,0,-10], [-16,0,-36], [0,0,-26], [16,0,-36], [28,0,-10], [40,0,-1], [6,0,8]],
      exhausts: [
        { pos: [0, -0.6, -26], weight: 1.0 },
        { pos: [-16, 0, -36], weight: 0.8 },
        { pos: [16, 0, -36], weight: 0.8 }
      ]
    }
  ];

  const TRAIL_DEFS = [
    {
      id: 0,
      name: '宣纸星尘',
      en: 'Paper Starlight',
      vibe: '暖金烬屑 · 素纸星芒',
      desc: '经典的暖金琥珀色宣纸纤维微光，伴随细密星尘火花在尾流中缓缓散落，如墨海中的金色呼吸。',
      colors: {
        core: [255, 248, 220],
        main: [245, 185, 65],
        secondary: [255, 125, 35],
        dark: [140, 80, 25],
        hex: '#f5b941',
        gradient: 'linear-gradient(135deg, #fff0c2, #f5b941, #e06014)'
      },
      particleCount: 18,
      spread: 6.5,
      sparkleRate: 0.4
    },
    {
      id: 1,
      name: '离子幽蓝',
      en: 'Ion Azure',
      vibe: '电浆霓虹 · 赛博丝带',
      desc: '高能电离等离子体激波，呈现冰晶青蓝与极光靛青的双重波浪干涉，散发尖锐的超光速折跃气息。',
      colors: {
        core: [225, 255, 255],
        main: [0, 225, 255],
        secondary: [35, 110, 255],
        dark: [15, 45, 140],
        hex: '#00e1ff',
        gradient: 'linear-gradient(135deg, #e1ffff, #00e1ff, #236eff)'
      },
      particleCount: 22,
      spread: 7.2,
      sparkleRate: 0.7
    },
    {
      id: 2,
      name: '虚空幻紫',
      en: 'Void Amethyst',
      vibe: '引力漩涡 · 暗质粒子',
      desc: '撕裂时空维度的深紫罗兰量子漩涡，螺旋扭转的暗物质粉尘宛若加甘图亚边缘跳动的奇点微光。',
      colors: {
        core: [245, 215, 255],
        main: [175, 75, 255],
        secondary: [255, 55, 185],
        dark: [75, 20, 130],
        hex: '#af4bff',
        gradient: 'linear-gradient(135deg, #f5d7ff, #af4bff, #ff37b9)'
      },
      particleCount: 20,
      spread: 8.0,
      sparkleRate: 0.6
    },
    {
      id: 3,
      name: '暮光红绡',
      en: 'Twilight Crimson',
      vibe: '日冕激波 · 炽焰余晖',
      desc: '恒星耀斑爆发时的狂暴炽热红绡，白炽核心伴随滚烫的太阳风粒子流，在曲速推进时如同一柄斩天烈刃。',
      colors: {
        core: [255, 240, 205],
        main: [255, 50, 50],
        secondary: [255, 120, 25],
        dark: [140, 20, 20],
        hex: '#ff3232',
        gradient: 'linear-gradient(135deg, #fff0cd, #ff3232, #ff7819)'
      },
      particleCount: 24,
      spread: 9.0,
      sparkleRate: 0.8
    }
  ];

  // ==========================================================================
  // 2. FLEET CUSTOMIZER SINGLETON
  // ==========================================================================

  const FleetCustomizer = {
    hulls: HULL_DEFS,
    trails: TRAIL_DEFS,

    selectedHull: 0,
    selectedTrail: 0,

    isOpen: false,
    initialized: false,

    // Runtime game hooks (injected via init)
    game: null,

    // Dynamic Trail Emitters History: Map of craft => history points
    trailHistory: new Map(),

    // 3D Turntable Preview State
    turntable: {
      canvas: null,
      ctx: null,
      yaw: 0.75,
      pitch: 0.32,
      autoRotate: true,
      dragging: false,
      lastX: 0,
      lastY: 0,
      time: 0,
      particles: [],
      animId: null
    },

    // ------------------------------------------------------------------------
    // Persistence & State Management
    // ------------------------------------------------------------------------
    loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (typeof parsed.hull === 'number' && parsed.hull >= 0 && parsed.hull < HULL_DEFS.length) {
            this.selectedHull = parsed.hull;
          }
          if (typeof parsed.trail === 'number' && parsed.trail >= 0 && parsed.trail < TRAIL_DEFS.length) {
            this.selectedTrail = parsed.trail;
          }
        }
      } catch (e) {
        console.warn('[FleetCustomizer] Could not load localStorage:', e);
      }
    },

    saveState() {
      try {
        const data = {
          hull: this.selectedHull,
          trail: this.selectedTrail,
          updatedAt: Date.now()
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch (e) {
        console.warn('[FleetCustomizer] Could not save localStorage:', e);
      }
    },

    getHull() {
      return this.selectedHull;
    },

    setHull(idx) {
      if (idx < 0 || idx >= HULL_DEFS.length) return;
      this.selectedHull = idx;
      this.saveState();
      this.trailHistory.clear();
      this.updateUI();
      if (this.game && typeof this.game.toast === 'function') {
        const h = HULL_DEFS[idx];
        this.game.toast(`舰队折纸重塑：${h.name} (${h.en}) · ${h.tag}`, 4);
      }
    },

    getTrail() {
      return this.selectedTrail;
    },

    setTrail(idx) {
      if (idx < 0 || idx >= TRAIL_DEFS.length) return;
      this.selectedTrail = idx;
      this.saveState();
      this.updateUI();
      if (this.game && typeof this.game.toast === 'function') {
        const t = TRAIL_DEFS[idx];
        this.game.toast(`量子曲速尾迹切换：${t.name} (${t.en}) · ${t.vibe}`, 4);
      }
    },

    // ------------------------------------------------------------------------
    // UI Modal & Drawer Management
    // ------------------------------------------------------------------------
    init(gameContext) {
      if (gameContext) this.game = gameContext;
      if (this.initialized) return;
      this.loadState();
      this.injectStyles();
      this.injectDOM();
      this.bindEvents();
      this.initTurntable();
      this.updateUI();
      this.initialized = true;
      console.log('[FleetCustomizer] Loaded successfully. Equipped Hull:', HULL_DEFS[this.selectedHull].name, '| Trail:', TRAIL_DEFS[this.selectedTrail].name);
    },

    toggle() {
      if (this.isOpen) this.close();
      else this.open();
    },

    open() {
      // Build 213 W3: 面板打开时隐藏右上 contract HUD，避免它压在面板标题/关闭键上（巡检实测 316/135px2 几何重叠）
      document.body.classList.add('sf-modal-open');
      this.isOpen = true;
      const modal = document.getElementById('hangar-modal');
      if (modal) {
        modal.classList.add('open');
      }
      const btn = document.getElementById('hangar-toggle');
      if (btn) btn.setAttribute('aria-pressed', 'true');
      this.updateUI();
      this.startTurntableLoop();
    },

    close() {
      // Build 213 W3: 面板关闭时恢复 contract HUD
      document.body.classList.remove('sf-modal-open');
      this.isOpen = false;
      const modal = document.getElementById('hangar-modal');
      if (modal) {
        modal.classList.remove('open');
      }
      const btn = document.getElementById('hangar-toggle');
      if (btn) btn.setAttribute('aria-pressed', 'false');
      this.stopTurntableLoop();
    },

    injectStyles() {
      if (document.getElementById('hangar-customizer-styles')) return;
      const style = document.createElement('style');
      style.id = 'hangar-customizer-styles';
      style.textContent = `
        /* Hangar Customizer Modal */
        #hangar-modal {
          position: absolute;
          inset: 0;
          z-index: 320;
          background: rgba(6, 11, 18, 0.88);
          backdrop-filter: blur(24px) saturate(160%);
          -webkit-backdrop-filter: blur(24px) saturate(160%);
          display: flex;
          justify-content: center;
          align-items: center;
          opacity: 0;
          pointer-events: none;
          transition: opacity 0.35s cubic-bezier(0.16, 1, 0.3, 1);
          padding: 24px;
        }
        #hangar-modal.open {
          opacity: 1;
          pointer-events: auto;
        }
        .hangar-container {
          width: 1060px;
          max-width: 95vw;
          height: 680px;
          max-height: 90vh;
          background: rgba(12, 19, 29, 0.94);
          border: 1px solid rgba(230, 237, 242, 0.22);
          box-shadow: 0 28px 72px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.12);
          display: flex;
          flex-direction: column;
          position: relative;
          overflow: hidden;
        }
        .hangar-header {
          padding: 20px 28px 16px;
          border-bottom: 1px solid rgba(230, 237, 242, 0.12);
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          background: rgba(16, 25, 38, 0.5);
        }
        .hangar-titles h2 {
          font-size: 21px;
          letter-spacing: 3px;
          margin: 0 0 4px;
          font-weight: 400;
          color: #e6edf2;
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .hangar-titles h2 span.icon-badge {
          font-size: 15px;
          background: rgba(245, 185, 65, 0.15);
          color: #f5b941;
          padding: 2px 7px;
          border-radius: 4px;
          border: 1px solid rgba(245, 185, 65, 0.3);
        }
        .hangar-titles p {
          font-size: 9.5px;
          letter-spacing: 2.2px;
          margin: 0;
          opacity: 0.6;
        }
        .hangar-close-btn {
          background: transparent;
          border: 1px solid rgba(230, 237, 242, 0.25);
          color: #e6edf2;
          padding: 8px 16px;
          border-radius: 20px;
          font-size: 11px;
          letter-spacing: 1.5px;
          transition: all 0.25s;
          cursor: pointer;
        }
        .hangar-close-btn:hover {
          background: rgba(230, 237, 242, 0.15);
          border-color: #e6edf2;
        }

        /* Modal Body: 2 Columns */
        .hangar-body {
          display: grid;
          grid-template-columns: 440px 1fr;
          flex: 1;
          min-height: 0;
          overflow: hidden;
        }

        /* Left Column: 3D Turntable Preview */
        .hangar-preview-col {
          border-right: 1px solid rgba(230, 237, 242, 0.12);
          display: flex;
          flex-direction: column;
          background: radial-gradient(circle at center, rgba(20, 32, 48, 0.6) 0%, rgba(9, 14, 22, 0.9) 100%);
          position: relative;
          padding: 16px;
        }
        .turntable-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 8px;
        }
        .turntable-header .badge {
          font-size: 9px;
          letter-spacing: 1.8px;
          color: #8fb6d8;
          background: rgba(143, 182, 216, 0.12);
          padding: 3px 8px;
          border-radius: 4px;
        }
        .turntable-wrapper {
          flex: 1;
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          border-radius: 6px;
          border: 1px solid rgba(230, 237, 242, 0.08);
          background: #070d14;
          cursor: grab;
          touch-action: none;
        }
        .turntable-wrapper.dragging {
          cursor: grabbing;
        }
        #hangar-turntable-canvas {
          display: block;
          width: 100%;
          height: 100%;
        }
        .turntable-hint {
          position: absolute;
          bottom: 10px;
          left: 50%;
          transform: translateX(-50%);
          font-size: 9px;
          letter-spacing: 1.2px;
          color: rgba(230, 237, 242, 0.45);
          pointer-events: none;
          white-space: nowrap;
          background: rgba(6, 11, 18, 0.6);
          padding: 3px 10px;
          border-radius: 12px;
          border: 1px solid rgba(255, 255, 255, 0.06);
        }
        .turntable-meta {
          margin-top: 12px;
          background: rgba(16, 24, 35, 0.7);
          border: 1px solid rgba(230, 237, 242, 0.1);
          border-radius: 6px;
          padding: 12px 14px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .turntable-meta-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 11px;
        }
        .turntable-meta-row .label {
          color: rgba(230, 237, 242, 0.55);
          letter-spacing: 1px;
        }
        .turntable-meta-row .val {
          color: #f5b941;
          font-weight: 500;
        }

        /* Right Column: Customization Selectors */
        .hangar-select-col {
          display: flex;
          flex-direction: column;
          padding: 20px 26px;
          overflow-y: auto;
          gap: 22px;
        }
        .select-section-title {
          font-size: 13px;
          letter-spacing: 2px;
          color: #e6edf2;
          margin-bottom: 10px;
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .select-section-title::before {
          content: "";
          display: inline-block;
          width: 3px;
          height: 13px;
          background: #f5b941;
          border-radius: 2px;
        }
        .section-desc {
          font-size: 10px;
          letter-spacing: 1px;
          color: rgba(230, 237, 242, 0.5);
          margin-top: -6px;
          margin-bottom: 12px;
        }

        /* Card Grids */
        .hull-cards-grid, .trail-cards-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 12px;
        }

        /* Hull Card */
        .hangar-card {
          background: rgba(16, 24, 36, 0.7);
          border: 1px solid rgba(230, 237, 242, 0.12);
          border-radius: 6px;
          padding: 14px;
          cursor: pointer;
          transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
          display: flex;
          flex-direction: column;
          gap: 8px;
          position: relative;
        }
        .hangar-card:hover {
          background: rgba(23, 34, 50, 0.85);
          border-color: rgba(230, 237, 242, 0.35);
          transform: translateY(-2px);
        }
        .hangar-card.active {
          background: rgba(26, 40, 60, 0.95);
          border-color: #f5b941;
          box-shadow: 0 0 16px rgba(245, 185, 65, 0.25), inset 0 0 8px rgba(245, 185, 65, 0.1);
        }
        .card-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .card-id-badge {
          font-size: 9px;
          letter-spacing: 1.5px;
          color: rgba(230, 237, 242, 0.6);
          background: rgba(255, 255, 255, 0.06);
          padding: 2px 6px;
          border-radius: 3px;
        }
        .hangar-card.active .card-id-badge {
          color: #f5b941;
          background: rgba(245, 185, 65, 0.15);
        }
        .card-active-pill {
          font-size: 8.5px;
          letter-spacing: 1px;
          color: #f5b941;
          display: none;
          font-weight: 600;
        }
        .hangar-card.active .card-active-pill {
          display: inline-block;
        }
        .card-name-row {
          display: flex;
          align-items: baseline;
          gap: 8px;
        }
        .card-name {
          font-size: 15px;
          color: #e6edf2;
          font-weight: 500;
          letter-spacing: 1px;
        }
        .card-sub {
          font-size: 10px;
          color: rgba(230, 237, 242, 0.45);
          letter-spacing: 0.5px;
        }
        .card-tag {
          font-size: 9.5px;
          color: #8fb6d8;
          letter-spacing: 0.8px;
        }
        .card-desc {
          font-size: 9.5px;
          line-height: 1.55;
          color: rgba(230, 237, 242, 0.6);
        }

        /* Trail Card */
        .trail-card {
          padding: 12px 14px;
        }
        .trail-swatch-bar {
          height: 6px;
          border-radius: 3px;
          margin-bottom: 4px;
          box-shadow: 0 0 10px currentColor;
        }
        .trail-card.active {
          border-color: #00e1ff;
          box-shadow: 0 0 16px rgba(0, 225, 255, 0.25);
        }
        .trail-card.active .card-active-pill {
          color: #00e1ff;
        }

        /* Footer status bar */
        .hangar-footer-bar {
          margin-top: auto;
          padding-top: 14px;
          border-top: 1px solid rgba(230, 237, 242, 0.1);
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 10px;
          color: rgba(230, 237, 242, 0.5);
        }
        .hangar-footer-bar .storage-badge {
          color: #8fb6d8;
          letter-spacing: 1px;
        }

        @media (max-width: 900px) {
          .hangar-body {
            grid-template-columns: 1fr;
            overflow-y: auto;
          }
          .hangar-preview-col {
            height: 280px;
            border-right: none;
            border-bottom: 1px solid rgba(230, 237, 242, 0.12);
          }
        }
      `;
      document.head.appendChild(style);
    },

    injectDOM() {
      // 1. Check/inject HUD toggle button
      let btn = document.getElementById('hangar-toggle');
      if (!btn) {
        const controls = document.getElementById('controls');
        if (controls) {
          btn = document.createElement('button');
          btn.className = 'control';
          btn.id = 'hangar-toggle';
          btn.setAttribute('title', '舰队折纸坞 · 舰体与尾迹定制 (H)');
          btn.setAttribute('aria-label', '舰队折纸坞');
          btn.innerHTML = `
            <span class="icon hangar-icon">
              <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3">
                <polygon points="8,1.5 12.5,6.5 8,14.5 3.5,6.5" stroke="currentColor" stroke-linejoin="round"/>
                <line x1="3.5" y1="6.5" x2="12.5" y2="6.5" stroke="currentColor"/>
                <line x1="8" y1="1.5" x2="8" y2="14.5" stroke="currentColor"/>
                <polygon points="3.5,6.5 1,10 4,11" stroke="currentColor" stroke-linejoin="round"/>
                <polygon points="12.5,6.5 15,10 12,11" stroke="currentColor" stroke-linejoin="round"/>
              </svg>
            </span>
          `;
          const settingsToggle = document.getElementById('settings-toggle');
          if (settingsToggle) {
            controls.insertBefore(btn, settingsToggle);
          } else {
            controls.appendChild(btn);
          }
        }
      }

      // 2. Check/inject modal container
      if (document.getElementById('hangar-modal')) return;

      const modal = document.createElement('section');
      modal.id = 'hangar-modal';
      modal.setAttribute('aria-label', '舰队折纸坞');
      modal.innerHTML = `
        <div class="hangar-container">
          <div class="hangar-header">
            <div class="hangar-titles">
              <h2 class="serif">
                <span class="icon-badge">✦</span>
                舰队折纸坞 · 舰体与尾迹定制
              </h2>
              <p class="mono">FLEET ORIGAMI HANGAR // COSMETIC & WARP TRAIL ENGINE</p>
            </div>
            <button class="hangar-close-btn mono" id="hangar-close-btn">关闭 <span class="kbd-hint">[ESC]</span></button>
          </div>
          <div class="hangar-body">
            <!-- Left: 3D Turntable Preview -->
            <div class="hangar-preview-col">
              <div class="turntable-header">
                <span class="badge mono">3D TURNTABLE PREVIEW</span>
                <span class="mono" id="turntable-angle-label" style="font-size:9.5px; opacity:0.65;">ROT: 45°</span>
              </div>
              <div class="turntable-wrapper" id="turntable-wrapper">
                <canvas id="hangar-turntable-canvas" width="400" height="360"></canvas>
                <div class="turntable-hint mono">按住拖拽 360° 旋转 · 实时纸艺折痕与金箔光泽</div>
              </div>
              <div class="turntable-meta" id="turntable-meta">
                <!-- Dynamically populated -->
              </div>
            </div>

            <!-- Right: Customization Selectors -->
            <div class="hangar-select-col">
              <!-- Hulls -->
              <div class="select-section">
                <div class="select-section-title serif">折纸旗舰舰体几何 (Origami Hull Geometries)</div>
                <div class="section-desc mono">高精度三维折叠网格 · 空间折纸气动学 · 旗舰金箔点缀</div>
                <div class="hull-cards-grid" id="hull-cards-container">
                  <!-- Injected via renderHullCards() -->
                </div>
              </div>

              <!-- Trails -->
              <div class="select-section">
                <div class="select-section-title serif">量子曲速丝带尾迹 (Dynamic Quantum Warp Trails)</div>
                <div class="section-desc mono">粒子动力学着色器 · 随曲速引擎动态拉伸 (1.0c / 5.0c / 15.0c)</div>
                <div class="trail-cards-grid" id="trail-cards-container">
                  <!-- Injected via renderTrailCards() -->
                </div>
              </div>

              <!-- Footer info -->
              <div class="hangar-footer-bar mono">
                <span class="storage-badge">● 本地持久化：localStorage['starfield_fleet_custom_v1']</span>
                <span>全舰队已实时同步装备</span>
              </div>
            </div>
          </div>
        </div>
      `;

      const world = document.getElementById('world') || document.body;
      world.appendChild(modal);
    },

    bindEvents() {
      // Toggle button
      const btn = document.getElementById('hangar-toggle');
      if (btn && !btn._customizerBound) {
        btn._customizerBound = true;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.toggle();
        });
      }

      // Close button
      const closeBtn = document.getElementById('hangar-close-btn');
      if (closeBtn) {
        closeBtn.onclick = () => this.close();
      }

      // Hotkey listener: H to toggle, Escape to close if open
      window.addEventListener('keydown', (e) => {
        if ((typeof currentMode !== 'undefined' && currentMode !== 'cruise') || (window.currentMode && window.currentMode !== 'cruise')) return;
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.altKey && !e.metaKey) {
          e.preventDefault();
          this.toggle();
        } else if (e.key === 'Escape' && this.isOpen) {
          e.preventDefault();
          this.close();
        }
      });
    },

    updateUI() {
      this.renderHullCards();
      this.renderTrailCards();
      this.renderTurntableMeta();
    },

    renderHullCards() {
      const container = document.getElementById('hull-cards-container');
      if (!container) return;

      container.innerHTML = HULL_DEFS.map((h) => {
        const active = h.id === this.selectedHull;
        return `
          <div class="hangar-card ${active ? 'active' : ''}" data-hull-id="${h.id}">
            <div class="card-top mono">
              <span class="card-id-badge">H-0${h.id + 1}</span>
              <span class="card-active-pill">● 已装备 EQUIPPED</span>
            </div>
            <div class="card-name-row">
              <span class="card-name serif">${h.name}</span>
              <span class="card-sub mono">${h.en}</span>
            </div>
            <div class="card-tag mono">${h.tag}</div>
            <div class="card-desc serif">${h.desc}</div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('.hangar-card').forEach((card) => {
        card.onclick = () => {
          const id = parseInt(card.getAttribute('data-hull-id'), 10);
          this.setHull(id);
        };
      });
    },

    renderTrailCards() {
      const container = document.getElementById('trail-cards-container');
      if (!container) return;

      container.innerHTML = TRAIL_DEFS.map((t) => {
        const active = t.id === this.selectedTrail;
        return `
          <div class="hangar-card trail-card ${active ? 'active' : ''}" data-trail-id="${t.id}">
            <div class="trail-swatch-bar" style="background: ${t.colors.gradient}; color: ${t.colors.hex};"></div>
            <div class="card-top mono">
              <span class="card-id-badge">T-0${t.id + 1}</span>
              <span class="card-active-pill">● 生效中 ACTIVE</span>
            </div>
            <div class="card-name-row">
              <span class="card-name serif">${t.name}</span>
              <span class="card-sub mono">${t.en}</span>
            </div>
            <div class="card-tag mono">${t.vibe}</div>
            <div class="card-desc serif">${t.desc}</div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('.trail-card').forEach((card) => {
        card.onclick = () => {
          const id = parseInt(card.getAttribute('data-trail-id'), 10);
          this.setTrail(id);
        };
      });
    },

    renderTurntableMeta() {
      const meta = document.getElementById('turntable-meta');
      if (!meta) return;

      const hull = HULL_DEFS[this.selectedHull];
      const trail = TRAIL_DEFS[this.selectedTrail];

      meta.innerHTML = `
        <div class="turntable-meta-row mono">
          <span class="label">当前旗舰舰体</span>
          <span class="val">${hull.name} (${hull.en})</span>
        </div>
        <div class="turntable-meta-row mono">
          <span class="label">折纸多边形结构</span>
          <span class="val">${hull.faces.length} 面 / ${hull.creases.length} 折痕</span>
        </div>
        <div class="turntable-meta-row mono">
          <span class="label">量子尾迹着色器</span>
          <span class="val" style="color:${trail.colors.hex}">${trail.name} (${trail.en})</span>
        </div>
        <div class="turntable-meta-row mono">
          <span class="label">曲速激波响应</span>
          <span class="val">1.0c 巡航 / 5.0c 激波 / 15.0c 丝带</span>
        </div>
      `;
    },

    // ------------------------------------------------------------------------
    // 3. INTERACTIVE 3D TURNTABLE PREVIEW ENGINE
    // ------------------------------------------------------------------------
    initTurntable() {
      const canvas = document.getElementById('hangar-turntable-canvas');
      if (!canvas) return;
      this.turntable.canvas = canvas;
      this.turntable.ctx = canvas.getContext('2d');

      const wrapper = document.getElementById('turntable-wrapper');
      if (!wrapper) return;

      const onStart = (clientX, clientY) => {
        this.turntable.dragging = true;
        this.turntable.autoRotate = false;
        this.turntable.lastX = clientX;
        this.turntable.lastY = clientY;
        wrapper.classList.add('dragging');
      };

      const onMove = (clientX, clientY) => {
        if (!this.turntable.dragging) return;
        const dx = clientX - this.turntable.lastX;
        const dy = clientY - this.turntable.lastY;
        this.turntable.lastX = clientX;
        this.turntable.lastY = clientY;

        this.turntable.yaw += dx * 0.012;
        this.turntable.pitch = Math.max(-0.45, Math.min(0.85, this.turntable.pitch + dy * 0.01));

        const angleLabel = document.getElementById('turntable-angle-label');
        if (angleLabel) {
          const deg = Math.round((this.turntable.yaw % (Math.PI * 2)) * (180 / Math.PI));
          angleLabel.textContent = `ROT: ${deg}°`;
        }
      };

      const onEnd = () => {
        this.turntable.dragging = false;
        wrapper.classList.remove('dragging');
        setTimeout(() => {
          if (!this.turntable.dragging) this.turntable.autoRotate = true;
        }, 3200);
      };

      wrapper.addEventListener('mousedown', (e) => onStart(e.clientX, e.clientY));
      window.addEventListener('mousemove', (e) => onMove(e.clientX, e.clientY));
      window.addEventListener('mouseup', onEnd);

      wrapper.addEventListener('touchstart', (e) => {
        if (e.touches.length > 0) onStart(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: true });
      window.addEventListener('touchmove', (e) => {
        if (e.touches.length > 0) onMove(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: true });
      window.addEventListener('touchend', onEnd);
      window.addEventListener('touchcancel', onEnd);
    },

    startTurntableLoop() {
      if (this.turntable.animId) return;

      const render = () => {
        if (!this.isOpen) {
          this.turntable.animId = null;
          return;
        }
        this.renderTurntableFrame();
        this.turntable.animId = requestAnimationFrame(render);
      };
      this.turntable.animId = requestAnimationFrame(render);
    },

    stopTurntableLoop() {
      if (this.turntable.animId) {
        cancelAnimationFrame(this.turntable.animId);
        this.turntable.animId = null;
      }
    },

    getTurntableState() {
      return {
        yaw: this.turntable.yaw,
        pitch: this.turntable.pitch,
        autoRotate: this.turntable.autoRotate,
        selectedHull: this.selectedHull,
        selectedTrail: this.selectedTrail
      };
    },

    renderTurntableFrame() {
      const { canvas, ctx } = this.turntable;
      if (!canvas || !ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      this.turntable.time += 0.016;
      const t = this.turntable.time;

      if (this.turntable.autoRotate) {
        this.turntable.yaw += 0.014;
        const angleLabel = document.getElementById('turntable-angle-label');
        if (angleLabel) {
          const deg = Math.round((this.turntable.yaw % (Math.PI * 2)) * (180 / Math.PI));
          angleLabel.textContent = `ROT: ${deg}°`;
        }
      }

      ctx.clearRect(0, 0, w, h);

      // Background vignette
      const bgGrad = ctx.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, w * 0.65);
      bgGrad.addColorStop(0, '#0c1522');
      bgGrad.addColorStop(1, '#05090f');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2 + 15;
      const zoom = 4.2;
      const yaw = this.turntable.yaw;
      const pitch = this.turntable.pitch;

      // 1. Draw Pedestal Holographic Circles
      ctx.save();
      ctx.translate(cx, cy + 90);
      ctx.scale(1, 0.38);
      ctx.strokeStyle = 'rgba(143, 182, 216, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, 110, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(245, 185, 65, 0.25)';
      ctx.beginPath();
      ctx.arc(0, 0, 75, 0, Math.PI * 2);
      ctx.stroke();

      // Radial ticks
      ctx.strokeStyle = 'rgba(143, 182, 216, 0.2)';
      for (let i = 0; i < 12; i++) {
        const rad = (i / 12) * Math.PI * 2 + yaw * 0.5;
        ctx.beginPath();
        ctx.moveTo(Math.cos(rad) * 65, Math.sin(rad) * 65);
        ctx.lineTo(Math.cos(rad) * 110, Math.sin(rad) * 110);
        ctx.stroke();
      }
      ctx.restore();

      // 2. Project & Render 3D Origami Mesh
      const hull = HULL_DEFS[this.selectedHull];
      const flap = Math.sin(t * 3.5) * 0.72;
      const vertices = hull.getVertices(flap, t);

      // 3D rotation & projection helper
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
      const bob = Math.sin(t * 2.2) * 4;

      const project = (pt) => {
        let x = pt[0];
        let y = pt[1] + bob;
        let z = pt[2];

        // Rotate Pitch (X axis)
        const y1 = y * cosP - z * sinP;
        const z1 = y * sinP + z * cosP;

        // Rotate Yaw (Y axis)
        const x2 = x * cosY + z1 * sinY;
        const z2 = -x * sinY + z1 * cosY;

        // Perspective
        const fov = 340;
        const dist = 140;
        const scale = fov / (fov + z2 + dist);

        return {
          x: cx + x2 * scale * zoom,
          y: cy - y1 * scale * zoom,
          z: z2,
          origX: x2,
          origY: y1,
          origZ: z2
        };
      };

      const projected = {};
      for (const k in vertices) {
        projected[k] = project(vertices[k]);
      }

      // Sort faces by depth
      const sortedFaces = hull.faces.map((f) => {
        const pts = f.pts.map(p => projected[p]);
        const avgZ = (pts[0].z + pts[1].z + pts[2].z) / 3;
        return { f, pts, avgZ };
      }).sort((a, b) => b.avgZ - a.avgZ);

      // Trail color palette
      const trail = TRAIL_DEFS[this.selectedTrail];

      // Draw shadow under craft
      ctx.save();
      ctx.beginPath();
      const shadowPts = hull.shadowShape.map(p => {
        const pr = project([p[0], -28, p[2]]);
        return [pr.x, pr.y + 40];
      });
      ctx.moveTo(shadowPts[0][0], shadowPts[0][1]);
      for (let i = 1; i < shadowPts.length; i++) ctx.lineTo(shadowPts[i][0], shadowPts[i][1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.filter = 'blur(6px)';
      ctx.fill();
      ctx.restore();

      // Render Turntable Particles (Engine trail preview)
      if (Math.random() < 0.4) {
        const ex = hull.exhausts[Math.floor(Math.random() * hull.exhausts.length)];
        const pr = project(ex.pos);
        this.turntable.particles.push({
          x: pr.x,
          y: pr.y,
          vx: (Math.random() - 0.5) * 1.5,
          vy: Math.random() * 2 + 1,
          life: 0,
          ttl: 35 + Math.random() * 20,
          size: 1.5 + Math.random() * 2.5
        });
      }

      ctx.save();
      for (let i = this.turntable.particles.length - 1; i >= 0; i--) {
        const p = this.turntable.particles[i];
        p.life++;
        p.x += p.vx;
        p.y += p.vy;
        if (p.life > p.ttl) {
          this.turntable.particles.splice(i, 1);
          continue;
        }
        const alpha = Math.sin((p.life / p.ttl) * Math.PI) * 0.75;
        ctx.fillStyle = `rgba(${trail.colors.main[0]}, ${trail.colors.main[1]}, ${trail.colors.main[2]}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Light direction from upper-left-front
      const lx = -0.45, ly = 0.75, lz = -0.48;
      const lLen = Math.hypot(lx, ly, lz);

      // Draw mesh faces with crease shading & foil highlights
      for (const item of sortedFaces) {
        const { f, pts } = item;
        const p0 = pts[0], p1 = pts[1], p2 = pts[2];

        // Face normal in 3D
        const ux = p1.origX - p0.origX, uy = p1.origY - p0.origY, uz = p1.origZ - p0.origZ;
        const vx = p2.origX - p0.origX, vy = p2.origY - p0.origY, vz = p2.origZ - p0.origZ;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen; ny /= nLen; nz /= nLen;

        const dot = (nx * lx + ny * ly + nz * lz) / lLen;
        const diff = Math.max(0.18, Math.min(1.0, 0.45 + dot * 0.55));

        // Color blending for origami paper with metallic foil accents
        let baseR = 230, baseG = 236, baseB = 242; // Classic paper
        if (f.type === 'edge') {
          baseR = 195; baseG = 205; baseB = 216;
        } else if (f.type === 'fold') {
          baseR = 215; baseG = 222; baseB = 230;
        } else if (f.type === 'shade') {
          baseR = 175; baseG = 186; baseB = 198;
        }

        // Gold Foil Highlight on Flagship Crest
        let foilSpec = 0;
        if (dot > 0.55) {
          foilSpec = Math.pow(dot, 6) * 0.35;
        }

        const r = Math.min(255, Math.round(baseR * diff + foilSpec * 255));
        const g = Math.min(255, Math.round(baseG * diff + foilSpec * 200));
        const b = Math.min(255, Math.round(baseB * diff + foilSpec * 80));

        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.closePath();

        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fill();

        // Paper crease stroke
        ctx.strokeStyle = `rgba(30, 42, 58, 0.35)`;
        ctx.lineWidth = 0.75;
        ctx.stroke();
      }

      // Draw Crease Lines
      ctx.strokeStyle = 'rgba(70, 95, 125, 0.55)';
      ctx.lineWidth = 1.0;
      for (const edge of hull.creases) {
        const pa = projected[edge[0]];
        const pb = projected[edge[1]];
        if (pa && pb) {
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
          ctx.stroke();
        }
      }

      // Golden Foil Leading Edge on flagship
      if (projected.nose && (projected.wtl || projected.wingTipL)) {
        ctx.strokeStyle = 'rgba(245, 185, 65, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        const tipL = projected.wtl || projected.wingTipL || projected.bladeOuterL;
        const tipR = projected.wtr || projected.wingTipR || projected.bladeOuterR;
        if (tipL && tipR) {
          ctx.moveTo(tipL.x, tipL.y);
          ctx.lineTo(projected.nose.x, projected.nose.y);
          ctx.lineTo(tipR.x, tipR.y);
          ctx.stroke();
        }
      }
    },

    // ------------------------------------------------------------------------
    // 4. HIGH-PERFORMANCE FLEET & TRAIL CANVAS 2D RENDERING ENGINE
    // ------------------------------------------------------------------------
    /**
     * Seamless replacement/hook for drawFleet(fleet).
     * Maintains strict zero performance overhead (60 FPS).
     */
    drawFleet(fleet) {
      if (!fleet || !fleet.length) return;

      const hull = HULL_DEFS[this.selectedHull];
      const trail = TRAIL_DEFS[this.selectedTrail];

      // Resolve game environment hooks
      const g = this.game || {};
      const craftWorld = g.craftWorld || window.craftWorld;
      const craftTransform = g.craftTransform || window.craftTransform;
      const region = g.region || window.region;
      const poly = g.poly || window.poly;
      const line = g.line || window.line;
      const sprite = g.sprite || window.sprite;
      const glow = g.glow || window.glow;
      const blend = g.blend || window.blend;
      const shade = g.shade || window.shade;
      const project = g.project || window.project;
      const WarpDrive = g.WarpDrive || window.WarpDrive;
      const time = g.time !== undefined ? g.time : (window.time || 0);
      const cockpitBlend = g.cockpitBlend !== undefined ? g.cockpitBlend : (window.cockpitBlend || 0);
      const camera = g.camera || window.camera;
      const LEAD = g.LEAD !== undefined ? g.LEAD : (window.LEAD || 0);

      if (!craftWorld || !craftTransform || !poly || !line) {
        return; // Safe guard
      }

      // Compute dynamic warp stretch multiplier
      const currentWarp = WarpDrive ? (WarpDrive.currentWarp || 0) : 0;
      const warpGear = WarpDrive ? (WarpDrive.gearIndex || 0) : 0;
      const isHolding = WarpDrive ? (WarpDrive.isHolding || false) : false;

      // Warp speed factor: 1.0x at 1.0c, 2.8x at 5.0c, 6.5x at 15.0c
      const warpStretch = 1.0 + (currentWarp / 28) * 4.2 + (isHolding ? 1.5 : 0);

      // Iterate and draw each fleet ship
      for (let i = 0; i < fleet.length; i++) {
        const b = fleet[i];
        const pos = craftWorld(b);
        const p = region ? region(pos[0], pos[2]) : { craft: [230, 237, 242], craftShade: [160, 172, 186] };

        // Cockpit fade for first-person camera
        let nearCraft = 1;
        if (camera && camera.eye) {
          const dcam = Math.hypot(pos[0] - camera.eye[0], pos[1] - camera.eye[1], pos[2] - camera.eye[2]);
          nearCraft = cockpitBlend > 0.01 ? (1 - cockpitBlend * (1 - Math.max(0, Math.min(1, (dcam - 70) / 120)))) : 1;
          if (b === fleet[LEAD]) nearCraft = 1;
          if (nearCraft < 0.005) continue;
        }

        const isLead = (b === fleet[LEAD]);
        const flap = Math.sin(time * (b.frequency || 2.4) + (b.phase || 0)) * 0.72;

        // 1. Procedural 3D Mesh for current Hull
        const v = hull.getVertices(flap, time);
        const world = {};
        for (const k in v) {
          world[k] = craftTransform(b, v[k]);
        }

        // Color palette for paper folding
        const base = p.craft || [230, 237, 242];
        const fold = isLead ? blend([245, 185, 65], base, 0.45) : (p.craftShade ? blend(base, p.craftShade, 0.55) : [190, 200, 212]);
        const edge = isLead ? blend([255, 215, 0], base, 0.25) : (p.craftShade ? blend(base, p.craftShade, 0.82) : [160, 172, 186]);
        const darkShade = shade ? shade(base, 0.86) : [170, 180, 192];

        // Draw mesh faces with 3D normal directional lighting & washi translucency
        for (const face of hull.faces) {
          const p1 = world[face.pts[0]];
          const p2 = world[face.pts[1]];
          const p3 = world[face.pts[2]];
          if (!p1 || !p2 || !p3) continue;

          let col = base;
          if (face.type === 'fold') col = fold;
          else if (face.type === 'edge') col = edge;
          else if (face.type === 'shade') col = darkShade;

          // 3D Surface normal vector
          const u0 = p2[0] - p1[0], u1 = p2[1] - p1[1], u2 = p2[2] - p1[2];
          const v0 = p3[0] - p1[0], v1 = p3[1] - p1[1], v2 = p3[2] - p1[2];
          let nx = u1 * v2 - u2 * v1;
          let ny = u2 * v0 - u0 * v2;
          let nz = u0 * v1 - u1 * v0;
          const nl = Math.hypot(nx, ny, nz);
          if (nl > 1e-5) { nx /= nl; ny /= nl; nz /= nl; }

          // Directional starlight & normal dot product (Enhanced chiaroscuro facet contrast)
          const lx = 0.34, ly = 0.84, lz = -0.42;
          const dot = nx * lx + ny * ly + nz * lz;
          const diffuse = Math.max(0.36, Math.min(1.24, dot * 0.46 + 0.70));
          const translucency = Math.max(0, Math.min(0.42, -dot * 0.35 + 0.15)) * (isLead ? 1.25 : 0.78);

          let finalCol = shade ? shade(col, diffuse) : col;
          if (translucency > 0.02) {
            finalCol = blend(finalCol, isLead ? [255, 242, 214] : [236, 242, 250], translucency);
          }

          poly([p1, p2, p3], finalCol, { alpha: nearCraft });
        }

        // Draw crease lines with crisp architectural definition
        for (const c of hull.creases) {
          const p1 = world[c[0]];
          const p2 = world[c[1]];
          if (p1 && p2) {
            line([p1, p2], isLead ? [244, 208, 111] : (p.craftShade || [155, 168, 184]), (isLead ? 0.48 : 0.38) * nearCraft, isLead ? 0.72 : 0.58);
          }
        }

        // Flagship gold foil gleam lines
        if (isLead && world.nose && (world.wtl || world.wingTipL || world.bladeOuterL)) {
          const wL = world.wtl || world.wingTipL || world.bladeOuterL;
          const wR = world.wtr || world.wingTipR || world.bladeOuterR;
          line([wL, world.nose], [255, 224, 130], 0.84 * nearCraft, 1.05);
          line([world.nose, wR], [255, 224, 130], 0.84 * nearCraft, 1.05);
        }

        // 2. Dynamic Quantum Warp Trail Ribbon Emitter
        this.renderCraftTrail(b, world, hull, trail, warpStretch, nearCraft, time);
      }
    },

    /**
     * Renders dynamic quantum warp ribbon trails behind a craft.
     */
    renderCraftTrail(b, world, hull, trail, warpStretch, alphaMul, time) {
      const g = this.game || {};
      const poly = g.poly || window.poly;
      const line = g.line || window.line;
      const sprite = g.sprite || window.sprite;
      const glow = g.glow || window.glow;

      // Extract exhaust emitter point
      const exDef = hull.exhausts[0];
      const emitterPt = world.tail || world.centerNozzle || world.tailChevron || world.tailStinger || world.nose;
      if (!emitterPt) return;

      // Manage history Ring Buffer for this craft (Zero GC churn & batched polyline ribbons)
      const MAX_TRAIL_PTS = 24;
      let ring = this.trailHistory.get(b);
      if (!ring || !ring.slots || ring.slots.length !== MAX_TRAIL_PTS) {
        ring = {
          slots: new Array(MAX_TRAIL_PTS),
          ptsBuf: new Array(MAX_TRAIL_PTS),
          head: 0,
          count: 0
        };
        for (let s = 0; s < MAX_TRAIL_PTS; s++) {
          ring.slots[s] = { x: 0, y: 0, z: 0, time: 0 };
          ring.ptsBuf[s] = [0, 0, 0];
        }
        this.trailHistory.set(b, ring);
      }

      const maxPts = Math.min(MAX_TRAIL_PTS, Math.max(6, Math.round(10 * Math.min(2.4, warpStretch))));
      const curSlot = ring.slots[ring.head];
      curSlot.x = emitterPt[0];
      curSlot.y = emitterPt[1];
      curSlot.z = emitterPt[2];
      curSlot.time = time;
      ring.head = (ring.head + 1) % MAX_TRAIL_PTS;
      ring.count = Math.min(maxPts, ring.count + 1);

      if (ring.count < 2 || !line) return;

      const colMain = trail.colors.main;
      const colCore = trail.colors.core;
      const nPts = ring.count;
      const chain = [];
      for (let j = 0; j < nPts; j++) {
        const idx = (ring.head - 1 - j + MAX_TRAIL_PTS) % MAX_TRAIL_PTS;
        const pt = ring.slots[idx];
        const frac = j / nPts;
        const wave = Math.sin(time * 10.5 + j * 0.45) * (0.9 + frac * 2.6);
        const bp = ring.ptsBuf[j];
        bp[0] = pt.x + wave;
        bp[1] = pt.y;
        bp[2] = pt.z;
        chain.push(bp);
      }

      // Draw continuous tapered 3-stage calligraphic ribbon instead of 120 disjoint segment calls
      const mid1 = Math.max(2, Math.floor(nPts * 0.38));
      const mid2 = Math.max(mid1 + 1, Math.floor(nPts * 0.72));
      line(chain.slice(0, mid1 + 1), colMain, 0.72 * alphaMul, 2.25);
      line(chain.slice(0, mid1 + 1), colCore, 0.86 * alphaMul, 1.10);
      if (nPts > mid1 + 1) {
        line(chain.slice(mid1, Math.min(nPts, mid2 + 1)), colMain, 0.44 * alphaMul, 1.45);
        line(chain.slice(mid1, Math.min(nPts, mid2 + 1)), colCore, 0.52 * alphaMul, 0.75);
      }
      if (nPts > mid2 + 1) {
        line(chain.slice(mid2), colMain, 0.20 * alphaMul, 0.85);
      }

      // Spawn drifting warp spark particles at high speeds
      if (warpStretch > 1.4 && sprite && Math.random() < 0.35) {
        const sparkIdx = (ring.head - 1 - Math.floor(Math.random() * Math.min(ring.count, 6)) + MAX_TRAIL_PTS) % MAX_TRAIL_PTS;
        const pt = ring.slots[sparkIdx];
        const spreadX = (Math.random() - 0.5) * 8 * warpStretch;
        const spreadY = (Math.random() - 0.5) * 6;
        sprite([pt.x + spreadX, pt.y + spreadY, pt.z], 1.8 * warpStretch, colMain, 'dust', 0.65 * alphaMul);
      }
    },

    /**
     * Seamless replacement/hook for drawCraftShadows(fleet).
     */
    drawCraftShadows(fleet) {
      if (!fleet || !fleet.length) return;

      const hull = HULL_DEFS[this.selectedHull];
      const g = this.game || {};
      const craftWorld = g.craftWorld || window.craftWorld;
      const craftTransform = g.craftTransform || window.craftTransform;
      const region = g.region || window.region;
      const poly = g.poly || window.poly;

      if (!craftWorld || !craftTransform || !poly) return;

      for (let i = 0; i < fleet.length; i++) {
        const b = fleet[i];
        const pos = craftWorld(b);
        const p = region ? region(pos[0], pos[2]) : { treeDark: [20, 30, 45], void: 0 };
        const height = pos[1];

        const pts = hull.shadowShape.map(v => {
          const q = craftTransform(b, v);
          return [q[0] + height * 0.37, 0.7, q[2] + height * 0.28];
        });

        poly(pts, p.treeDark || [20, 30, 45], {
          alpha: 0.11 * (1 - (p.void || 0) * 0.71)
        });
      }
    },

    /**
     * Seamless replacement/hook for drawShard(s, p, t).
     * Renders floating procedural folded paper shards & quantum dust flakes.
     */
    drawShard(s, p, t) {
      const g = this.game || {};
      const poly = g.poly || window.poly;
      const line = g.line || window.line;
      const blend = g.blend || window.blend;
      const shade = g.shade || window.shade;

      if (!poly) return;

      // Active trail tint
      const trail = TRAIL_DEFS[this.selectedTrail];
      const trailCol = trail.colors.main;

      const q = [null, null, null, null];
      if (typeof window.shardShape === 'function') {
        window.shardShape(s, t, q);
      } else {
        // Fallback procedural diamond shard
        const a = s.ang + t * s.spin;
        const cs = Math.cos(a) * s.w * 0.5;
        const sn = Math.sin(a) * s.w * 0.5;
        q[0] = [s.x - cs, s.y, s.z - sn];
        q[1] = [s.x, s.y + s.h * 0.5, s.z];
        q[2] = [s.x + cs, s.y, s.z + sn];
        q[3] = [s.x, s.y - s.h * 0.5, s.z];
      }

      if (q[0] && q[1] && q[2] && q[3]) {
        const shardColor = blend ? blend(p.wall || [180, 190, 205], trailCol, 0.22) : trailCol;
        poly(q, shardColor, { palette: p, alpha: 0.92 });

        const mid = q.map((v, i) => v.map((c, j) => (c + q[(i + 2) % 4][j]) * 0.5));
        poly([q[0], q[1], mid[1], mid[0]], shade ? shade(shardColor, 0.88) : shardColor, { palette: p, alpha: 0.88 });

        if (line) {
          line([q[0], q[2]], shade ? shade(shardColor, 0.75) : [120, 130, 150], 0.5, 0.55);
        }
      }
    }
  };

  // Expose globally
  root.FleetCustomizer = FleetCustomizer;

// ============================================================================
// Build 213 W4: trauma^2 三级镜头震动
// 与旧的 WarpDrive.shake / CinematicFX.shake 并列叠加，不改写它们。
// 设计要点（对齐 game-feel 规范）：
//   * 三级强度 small / medium / large，调用方按事件语义选级；
//   * 震动幅度用 trauma 的**平方**，所以衰减尾段收敛得干净；
//   * tick 用真实 dt 线性扣减，扣到 0 后幅度精确归零（不存在残震）；
//   * reset() 供状态切换/面板打开时强制清零。
// ============================================================================
// Build 213 W4: 图鉴里程碑永久反哺
// Codex.discovered 记录所有已解锁生态；达到 5/12/25/45 种即永久提升星尘结算。
// 与 tractor 词条**叠乘**（不是替换），且 ignoreMultiplier 的调用（系统补偿类）不吃加成。
// ============================================================================
// Build 213 W4: 航行结算简报（Voyage Debrief）
// 事件驱动的正反馈卡：撤离级收益（单次入账 >= 500 ST）时弹一次，不强锁操作、可一键关闭。
// 数据只统计「本次会话」：起航点、累计星尘/星核、弹弓次数（复用 SFProbe.surges）。
window.StarfieldDebrief = {
  THRESHOLD: 500,
  _el: null,
  _seenSurges: 0,
  _startTravel: 0,
  _departTs: 0,
  _lastAutoShowTs: 0,
  _credits: 0,
  _cores: 0,
  init: function () {
    var S = window.Starfield;
    var st = (S && S.getState) ? S.getState() : null;
    this._startTravel = (st && st.travel) || 0;
    this._seenSurges = (window.SFProbe && window.SFProbe.surges) || 0;
    this._departTs = performance.now();
    this._lastAutoShowTs = 0;
    this._credits = 0;
    this._cores = 0;
  },
  noteCredits: function (amount) { if (amount > 0) this._credits += amount; },
  noteCores: function (n) { if (n > 0) this._cores += n; },
  el: function () {
    if (this._el && document.body.contains(this._el)) return this._el;
    var d = document.createElement('div');
    d.id = 'sf-debrief';
    d.innerHTML =
      '<div class="sf-db-kicker">VOYAGE DEBRIEF // 航行结算</div>' +
      '<div class="sf-db-title">本趟航程已归档</div>' +
      '<div class="sf-db-rows"></div>' +
      '<div class="sf-db-exp" style="margin-top:8px;padding-top:8px;border-top:1px solid rgba(230,237,242,.12);display:flex;flex-direction:column;gap:6px"></div>' +
      '<button class="sf-db-close" type="button">' + ((typeof matchMedia !== 'undefined' && matchMedia('(pointer:coarse)').matches) ? '收下' : '收下 [ESC]') + '</button>';
    document.body.appendChild(d);
    var self = this;
    d.querySelector('.sf-db-close').addEventListener('click', function () { self.hide(); });
    this._el = d;
    return d;
  },
  show: function (opts) {
    var o = opts || {};
    if (!o.manual) this._lastAutoShowTs = performance.now();
    var S = window.Starfield;
    var st = (S && S.getState) ? S.getState() : null;
    var travelled = Math.max(0, ((st && st.travel) || 0) - this._startTravel);
    var surgesNow = (window.SFProbe && window.SFProbe.surges) || 0;
    var surges = Math.max(0, surgesNow - this._seenSurges);
    var credits = (o.credits != null) ? o.credits : this._credits;
    var cores = (o.cores != null) ? o.cores : this._cores;
    var rows = [
      ['航程', (travelled / 1000).toFixed(1) + ' KLY'],
      ['引力弹弓', surges + ' 次'],
      ['入账星尘', '✦ ' + Math.round(credits).toLocaleString() + ' ST'],
      ['入账星核', '✦ ' + Math.round(cores) + ' 颗']
    ];
    var m = (window.StarfieldCodexMilestone && window.StarfieldCodexMilestone.get) ? window.StarfieldCodexMilestone.get() : null;
    if (m && m.bonus > 0) rows.push(['图鉴里程碑', m.label + ' +' + Math.round(m.bonus * 100) + '%']);
    var expApi = window.SF_Expeditions;
    var expProg = (expApi && typeof expApi.check === 'function') ? expApi.check() : (expApi && typeof expApi.progress === 'function' ? expApi.progress() : null);
    if (expProg && expApi && expApi.active && !expApi.active.claimed) {
      var expText = (typeof expApi.formatSummary === 'function') ? expApi.formatSummary(expProg) : (expProg.done ? '已达成' : '进行中');
      rows.push([expProg.label || '远征契约', expText]);
    }
    var box = this.el();
    box.querySelector('.sf-db-rows').innerHTML = rows.map(function (r) {
      return '<div class="sf-db-row"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>';
    }).join('');
    var expBox = box.querySelector('.sf-db-exp');
    if (expBox && expApi) {
      var selfDb = this;
      expBox.innerHTML = '';
      if (expProg && expApi.active && !expApi.active.claimed) {
        if (expProg.done) {
          var claimBtn = document.createElement('button');
          claimBtn.type = 'button';
          claimBtn.className = 'sf-db-close';
          claimBtn.style.borderColor = 'rgba(244,208,111,.65)';
          claimBtn.style.color = '#f4d06f';
          var rewText = '+' + (expProg.reward.dust || 0) + ' ST' + (expProg.reward.cores ? (' · +' + expProg.reward.cores + ' 星核') : '');
          claimBtn.textContent = '✦ 领取远征奖励 (' + rewText + ')';
          claimBtn.addEventListener('click', function () {
            var res = expApi.claim();
            if (res && res.ok) selfDb.show(o);
          });
          expBox.appendChild(claimBtn);
        } else {
          var hint = document.createElement('div');
          hint.style.cssText = 'font-size:11px;color:rgba(230,237,242,.58);display:flex;justify-content:space-between;align-items:center;gap:8px';
          hint.textContent = '契约推进中 · 达成后可领取 ' + (expProg.reward.dust || 0) + ' ST' + (expProg.reward.cores ? (' + ' + expProg.reward.cores + ' 星核') : '');
          expBox.appendChild(hint);
        }
      } else {
        var pickLbl = document.createElement('div');
        pickLbl.style.cssText = 'font-size:10px;letter-spacing:.14em;color:rgba(230,237,242,.55)';
        pickLbl.textContent = '接取下一档动态远征契约：';
        expBox.appendChild(pickLbl);
        var btnRow = document.createElement('div');
        btnRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
        (expApi.TIERS || []).forEach(function (t) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'sf-db-close';
          b.style.flex = '1 1 auto';
          b.style.marginTop = '0';
          b.textContent = t.minutes + 'm · +' + t.reward.dust + 'ST' + (t.reward.cores ? ('/' + t.reward.cores + '核') : '');
          b.addEventListener('click', function () {
            expApi.begin(t.id);
            if (typeof window.toast === 'function') window.toast('✦ 已接取远征契约：' + t.label, 2.4);
            selfDb.show(o);
          });
          btnRow.appendChild(b);
        });
        expBox.appendChild(btnRow);
      }
    }
    if (window.StarfieldTrauma) window.StarfieldTrauma.bump('medium');
    if (document.body) document.body.classList.add('sf-debrief-open');
    box.classList.add('on');
    return true;
  },
  hide: function () {
    if (this._el) this._el.classList.remove('on');
    if (document.body) document.body.classList.remove('sf-debrief-open');
  },
  isOpen: function () { return !!(this._el && this._el.classList.contains('on')); }
};
// ============================================================================
// Build 214 W10: 奇观调试契约（供 tools/verify_space_events_3d.py 强制触发与断言）
// force() 走 window.__sfForceWonder 覆盖，不写进 chunk 数据 —— chunk 每帧重建，
// 直接改 ch 会在下一帧被冲掉。
// ============================================================================
window.StarfieldSpaceEvents3D = {
  _muted: false,
  // 已实现的奇观种类（验收工具按这个数组判断覆盖度）
  kinds: ['ice_meteor', 'pulsar_jet', 'dyson_ring'],
  implemented: function () { return this.kinds.slice(); },
  force: function (kind) {
    var E = window.StarfieldGPURendererV3;
    // 契约：返回对象（工具读 ok / count / field），不是 boolean。
    if (!E || !E.cam) return { ok: false, count: 0, reason: 'no engine' };
    var c = E.cam.position;
    var gx = c.x, gy = c.y, gz = -c.z;   // three 的 -z 即游戏坐标 +z
    if (kind === 'meteor_shower' || kind === 'ice_meteor') {
      window.__sfForceWonder = { kind: 'meteor_shower', data: {
        x: gx, y: gy + 200, z: gz + 3200, r: 2000, span: 5200,
        count: 96, seed: 0.42, announced: true } };
      return { ok: true, count: 1, field: 'iceMeteors' };
    }
    if (kind === 'pulsar_jet') {
      window.__sfForceWonder = { kind: 'pulsar_jet', data: {
        x: gx + 1600, y: gy + 400, z: gz + 5200, r: 300,
        tilt: 0.30, spin: 0.90, seed: 0.50, announced: true } };
      return { ok: true, count: 1, field: 'pulsars' };
    }
    if (kind === 'dyson_ring') {
      window.__sfForceWonder = { kind: 'dyson_ring', data: {
        x: gx, y: gy + 300, z: gz + 5600, r: 2800, tilt: 0.20,
        arcs: [0.00, 1.92, 4.10], arcLen: [0.93, 1.07, 0.88],
        seed: 0.50, announced: true } };
      return { ok: true, count: 1, field: 'dysonRings' };
    }
    return { ok: false, count: 0, reason: 'unknown kind' };
  },
  clear: function () { window.__sfForceWonder = null; return true; },
  mute: function (on) { this._muted = !!on; return this._muted; },
  state: function () {
    var E = window.StarfieldGPURendererV3 || {};
    var mp = E.meteorPool || [];
    var pp = E.pulsarPool || [];
    var dp = E.dysonPool || [];
    // 验收工具的契约：state().active[kind] 与 state().pool[kind].{free,capacity}
    var meteAct = (mp[0] && mp[0].points && mp[0].points.visible) ? 1 : 0;
    var pulsAct = 0;
    for (var i1 = 0; i1 < pp.length; i1++) { if (pp[i1] && pp[i1].group && pp[i1].group.visible) pulsAct++; }
    var dysAct = (dp[0] && dp[0].mesh && dp[0].mesh.visible) ? 1 : 0;
    return {
      muted: this._muted,
      forced: window.__sfForceWonder ? window.__sfForceWonder.kind : null,
      kinds: this.kinds.slice(),
      active: { ice_meteor: meteAct, pulsar_jet: pulsAct, dyson_ring: dysAct },
      pool: {
        ice_meteor: { free: Math.max(0, 1 - meteAct), capacity: 1 },
        pulsar_jet: { free: Math.max(0, pp.length - pulsAct), capacity: pp.length },
        dyson_ring: { free: Math.max(0, 1 - dysAct), capacity: 1 }
      },
      pools: { meteor: mp.length, pulsar: pp.length, dyson: dp.length },
      visible: { meteor: !!meteAct, pulsar: pulsAct > 0, dyson: !!dysAct },
      implemented: {
        meteor_shower: mp.length > 0,
        pulsar_jet: pp.length > 0,
        dyson_ring: dp.length > 0
      }
    };
  }
};
window.StarfieldCodexMilestone = {
  TIERS: [
    { n: 5, bonus: 0.05, label: '见习测绘' },
    { n: 12, bonus: 0.12, label: '远航测绘' },
    { n: 25, bonus: 0.20, label: '深空测绘' },
    { n: 45, bonus: 0.35, label: '全知测绘' }
  ],
  count: function () {
    try {
      if (window.Codex && window.Codex.discovered) return Object.keys(window.Codex.discovered).length;
      var raw = localStorage.getItem('starfield_codex_v1');
      if (raw) { var o = JSON.parse(raw); if (o && typeof o === 'object') return Object.keys(o).length; }
    } catch (e) {}
    return 0;
  },
  get: function () {
    var n = this.count(), hit = null, next = null;
    for (var i = 0; i < this.TIERS.length; i++) {
      if (n >= this.TIERS[i].n) hit = this.TIERS[i];
      else if (!next) next = this.TIERS[i];
    }
    return {
      count: n,
      bonus: hit ? hit.bonus : 0,
      label: hit ? hit.label : null,
      nextAt: next ? next.n : null,
      nextLabel: next ? next.label : null,
      progress: next ? Math.min(1, n / next.n) : 1
    };
  }
};
window.StarfieldTrauma = {
  value: 0,
  decay: 1.9,
  gain: 1.0,
  _t: 0,
  _out: { ox: 0, oy: 0, roll: 0, amp: 0 },
  LEVELS: { small: 0.24, medium: 0.50, large: 0.86 },
  _motionScale: function () {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0.32;
    } catch (e) {}
    return 1.0;
  },
  bump: function (level) {
    var add = typeof level === 'number' ? level : (this.LEVELS[level] || this.LEVELS.small);
    this.value = Math.min(1, this.value + add * this.gain);
    return this.value;
  },
  tick: function (realDt) {
    var d = (typeof realDt === 'number' && isFinite(realDt)) ? Math.max(0, Math.min(0.1, realDt)) : 0;
    if (this.value > 0) this.value = Math.max(0, this.value - this.decay * d);
    var out = this._out;
    if (this.value <= 0.0005) {
      this.value = 0;
      out.ox = 0; out.oy = 0; out.roll = 0; out.amp = 0;
      return 0;
    }
    this._t += d * 32.0;
    var a = this.value * this.value * this._motionScale();
    var t = this._t;
    out.ox = (Math.sin(t * 1.73) * 0.62 + Math.sin(t * 3.11) * 0.38) * a;
    out.oy = (Math.sin(t * 2.31) * 0.62 + Math.sin(t * 4.07) * 0.38) * a;
    out.roll = Math.sin(t * 1.19) * 0.022 * a;
    out.amp = a * 0.55;
    return out.amp;
  },
  sample: function () { return this._out; },
  reset: function () {
    this.value = 0;
    this._out.ox = 0; this._out.oy = 0; this._out.roll = 0; this._out.amp = 0;
    return 0;
  }
};
window.StarfieldHitStop = {
  _id: 0,
  _lastAt: 0,
  timeScale: 1.0,
  trigger: function (durationMs, slowScale) {
    var now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (now - this._lastAt < 260) return false;
    var dur = Math.max(25, Math.min(90, Number(durationMs) || 55));
    var slow = Math.max(0.05, Math.min(0.45, Number(slowScale) || 0.14));
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        dur = Math.min(dur, 28);
        slow = Math.max(slow, 0.45);
      }
    } catch (e) {}
    this._lastAt = now;
    var myId = ++this._id;
    this.timeScale = slow;
    var self = this;
    setTimeout(function () {
      if (myId === self._id) self.timeScale = 1.0;
    }, dur);
    return true;
  },
  scale: function () { return this.timeScale; },
  reset: function () { this._id++; this.timeScale = 1.0; }
};
window.StarfieldHaptics = {
  PATTERNS: {
    tick: 10,
    light: 12,
    medium: 18,
    scan: [12, 22, 16],
    warp1: [16],
    warp2: [20, 26, 36],
    slingshot: [16, 24, 40],
    shockwave: [26, 30, 56],
    success: [16, 28, 24],
    hatch_common: [14],
    hatch_rare: [16, 26, 20],
    hatch_epic: [18, 22, 26, 22, 34],
    hatch_legend: [22, 22, 30, 22, 46],
    hatch_myth: [24, 20, 32, 20, 54]
  },
  trigger: function (kindOrMs) {
    var nativeKind = (typeof kindOrMs === 'string') ? kindOrMs : (Number(kindOrMs) >= 30 ? 'heavy' : Number(kindOrMs) >= 16 ? 'medium' : 'light');
    try {
      if (window.StarfieldNative && typeof window.StarfieldNative.triggerHaptic === 'function') {
        window.StarfieldNative.triggerHaptic(nativeKind);
        return true;
      }
      if (window.StarfieldNativeHaptics && typeof window.StarfieldNativeHaptics.trigger === 'function') {
        window.StarfieldNativeHaptics.trigger(nativeKind);
        return true;
      }
    } catch (e) {}
    try {
      if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return false;
      var pat = (typeof kindOrMs === 'string') ? (this.PATTERNS[kindOrMs] || 12) : kindOrMs;
      if (!pat) return false;
      var ok = navigator.vibrate(pat);
      if (!ok && Array.isArray(pat) && pat.length) {
        var total = 0;
        for (var i = 0; i < pat.length; i += 2) total += pat[i];
        navigator.vibrate(Math.max(10, Math.min(90, total || pat[0])));
      }
      return true;
    } catch (e2) {
      try {
        if (Array.isArray(kindOrMs) && navigator && navigator.vibrate) navigator.vibrate(kindOrMs[0] || 16);
      } catch (e3) {}
      return false;
    }
  }
};

  // Auto-init on DOMContentLoaded if not already
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => FleetCustomizer.init());
    } else {
      FleetCustomizer.init();
    }
  }

})(typeof window !== 'undefined' ? window : this);

