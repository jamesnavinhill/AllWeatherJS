// The camera presets belong to the demo. The engine only receives the
// physical layout of the layers, the wind and the solar clock.
export const skies={
  drift:{season:0,day:235,hour:15+36/60,north:221,seed:759,pitch:.225,yaw:.19,adjust:0,fov:49,eye:88,
    preset:'fair',weather:{clouds:.317,speed:2.9,fog:.018},
    cloudscape:{bearing:345,spacing:536,development:.116,streets:.74,cirrus:.102}},
  shelf:{season:0,day:260,hour:17+25/60,north:57,seed:191,pitch:.212,yaw:.18,adjust:0,fov:47,eye:108,
    preset:'rain',weather:{clouds:.64,speed:8.2,rain:.91,fog:.011},
    cloudscape:{bearing:355,development:.58,streets:.61,shelf:.88,cirrus:.24,ripples:.52,stratus:.28,
      shower:{x:407,z:-1030,width:1161,depth:1205},opening:{x:-1215,z:-1845,width:1045,depth:1290}}},
  rays:{season:0,day:218,hour:17+18/60,north:90.2,seed:8301,pitch:.227,yaw:.14,adjust:-.083,fov:36,eye:77,
    preset:'cloudy',weather:{clouds:.688,speed:1.8,fog:.018},
    cloudscape:{bearing:9,development:.49,streets:.63,shelf:.957,cirrus:.38,ripples:.83,
      opening:{x:-112,z:-1490,width:439,depth:478}}},
  veil:{season:0,day:247,hour:17+55/60,north:94,seed:642,pitch:.16,yaw:.19,adjust:-.061,fov:36,eye:117,
    preset:'rain',weather:{clouds:.643,speed:4.7,rain:.99,fog:.018},
    cloudscape:{bearing:356,development:.18,streets:.74,shelf:.951,cirrus:.26,ripples:.33,stratus:.16,
      shower:{x:-416,z:-1161,width:925,depth:820},opening:{x:672,z:-2913,width:1830,depth:1660}}},
  prism:{season:0,day:235,hour:16+59/60,north:298,seed:773,pitch:.115,yaw:.14,adjust:-.028,fov:30,eye:101,
    preset:'rain',weather:{clouds:.573,speed:2.6,rain:.91,fog:.061},rainbow:.97,leafWater:.64,wetness:.48,
    cloudscape:{bearing:15,development:.45,streets:.24,shelf:.9,cirrus:.57,ripples:.28,stratus:.16,
      shower:{x:-112,z:-895,width:1134,depth:859}}},
  embers:{season:0,day:256,hour:18+20/60,north:74,seed:246,pitch:.262,yaw:.18,adjust:0,fov:49,eye:112,
    preset:'fair',weather:{clouds:.181,speed:4.3,fog:.004},
    cloudscape:{bearing:328,development:.13,streets:.67,cirrus:.26,ripples:.93}}
};
