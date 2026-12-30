/* global Dune2 */
/**
 * Soldiers seen from afar in the tank view.
 *
 * Every squad keeps both its men, and they fight and run at any range as they do up close
 * (js/fp/idle.js), whether or not the gun sight is in use. What the sight and the distance
 * do decide is how that is drawn: how often a squad's pose is worked out, and whether a
 * body is drawn with all its triangles or with a lighter set over the same vertices.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const NEAR = 40; // metres inside which every squad moves every frame
  const OLD = 68; // metres out to which men going round hulls always move every frame
  const MATE = 60; // metres inside which every squad shows its second man
  const MATES = 32; // squads beyond that which keep him too; a greater crowd thins out from the back
  const SPARSE = 0.08; // seconds between poses of a distant squad
  const SLOWEST = 0.2; // and of one in a great crowd or out of sight
  const SMOOTH = 10; // distant squads in the sight that move every frame
  const HALFWAY = 8; // and as many again that move at twice the usual rate
  const REACH = 60; // metres, as seen without zoom, out to which the sight smooths them
  const BUDGET = 12; // sparse poses worked out per frame before distant squads slow down
  const LIGHT = 28, HEAVY = 25; // metres, as seen without zoom, at which bodies change mesh
  const FULL = 16; // bodies beyond 12 m that may keep every triangle
  const SHADELESS = 45; // metres, as seen without zoom, beyond which men are left out of the occlusion pass
  const SHADOWS = 50; // metres inside which men cast shadows

  // Triangles of the lighter body, as 16-bit indices into the vertices of the full one.
  const SOURCE = 54495; // indices of the full body these were made from
  const TABLE = 'GgAmABQARwAtADAARwAwADQALQBHACYAJgBHABQAFABHAAQARwALAAQAeQBVAHoAZABVAFcAVQBkAHoAZwBkAGgAegBkAGoAegBqAG0AegBtAG8AegBvAIIAgAB6AIIAgACCAIMAhACHAIYAigCQAIwAigCMAI0AjACQAI8AjwCQAJMAkwCQAJUAkwCVAJYAmQCYAJwAmQCcAK8AmQCvAKkAqQCvAKoAqgCuAK0AqgCvALEAsQCvALIAyAC0AMYAtADIAMoAtADKAM0AzQDKAM4AzQDQANEAzQDRAN0A3QDRANMA0wDRANQA3QDTANUAzQDdALQAuQC0AN0A4wDdAOQA5QDkAN0A3QDVAOgA3QDoAOwA3QDsAOoA3QDqAOsA+QDvAP4A/gDvAOwA+gD5AP4A/gDsAAoBGwESARgBGwEYARoBGwEdARIBEgEdAR4BEgEeAQsBCwEeASEBIQEiASsBIQErASYBIQEmAQsBKQEmASsBKwEiAS8BKwEvAS4BMgErATQBNAErAS4BMgE0ATUBNQE0ATcBOQE8AUUBPwE8AUABPAE/ATcCTgFFAUoBSgFFATwBSgE8AUsBVQFOAVABVQFeAU4BXgFVAVsBXwFgAWEBYAFfAWMBYwFfAWYBZgFfAesZcAFyAXYBfgF2AXsBdgF+AZUBdgGVAXABcAGVAesZlQGLAesZnwGLAZUBlQF+AZsBmwGhAZUBlQGhAZ8BogGjAaQBtgGrAaoBtgGqAa4BrgGvAbkBrgG5AbYBqwG2AdYBtgG5AbgBuQGvAbsBtgG4AcUBxQG4Ab0BxQG9AcMBwwHEAcUBxQHEAckByQHEAcgBtgHOAdYB2wHqAeYB2wHmAdYB6gHtAewB6gHsAe4B6gHuAe8B9QHxAfIB9QH4AfcB+QH4AfsB+wH4AfUB+wH1AQAC9QHyAQAC8gEEAgACBgIHAggCCQIKAgsCDAINAg4CFQIzAhoCMwIqAi4CLgIqAjICLgIyAi8CNwIzAjsCEAJAAhUCMwIVAjsCOwIVAj0CPQIVAkACXgJTAlkCXgJZAm4CWQJ2Am4CcQJuAnYCeAJ9AoICeAKCAn4CfgKCAoACowKJApAClAKwApACkAKwAqMCsAJDA6MCxwKwArsCuwKwApQCsALHAjkDyALHAsYCywLIAswCyALLAtUC4ALVAucCyALVAjkDyAI5A8cCOQPVAuAC4ALnAvAC5wL/AvAC/wLbCgoD2woJAwoDCgMJAxID/wIKA/ACHQPwAgoDHQMKAxIDLgPwAh0D4ALwAi4DLgM5A+ACOQMuAz0DQwOwAj0DOQM9A7ACowNjA2IDowNiA14DowNeA1ADowNQA3MDdwOaA3MDmgN3A2IFYgV3A5EDkQN3A4EDkQOBA44DjgOBA4gDjgNWBZEDmgOjA3MDowPJA8gDYwOjA2UDZQOjA8gD5QPJA9wD3APJA6MD3AOjA2sF6APlA+kD6gPwAxgECAQNBA4EEQQNBAgEAwT3AwgECAT3AxEE9wPqAxgE9wMYBBoE9wMaBBEEEQQaBBkEIQQbBC8ERgRJBEwEUARdBEwERgRMBD8EXQQ/BEwEXQQmBD8EOAQmBC8EIQQvBCYEJgQ4BD8EewR/BJIEewSSBIoEoQSYBKMEpgSjBJgElASmBJgEoQSjBLAEoQSwBK4ErgSwBLUEuwTIBLYE2QQTBc8EyATPBLYE5gS2BBMFEwW2BM8E/wQIBfcECAX/BB4F9wQTBfEE8QQTBdkEEwX3BAgFEwUIBR4FHgXmBBMFHgX/BD8FPwUyBR4F/wRMBT8FMgU/BWoKago/BY4DVgV6BZEDowOaA2sFawWaA2IFkQN6BWIFYgV6BWsFrgWjBYUFkQWfBZkFnwWRBYUFnwWFBaMFnwWjBbwFrwWjBakFqQWjBa4FrwWxBbIFsgW0BbUFsgW1BbwFvAW1BbgFvAW4BeoFsgW8Ba8FrwW8BaMFxwWfBbwF5gW8BeoFvAXmBccFnwXHBZkFmQXHBcoFygXHBeYFygXmBdUF1QX+BQIG5gX+BdUF5wXmBeoF/gXmBecF/gXnBfQF9AX4Bf4FAgYaBgcGGgYCBv4F+AUaBv4FBwYaBjcGBwY3Bi8GGgb4BRMGGgYTBjcGEwYpBjcGLwY3BkoGNwYpBkMGLwZKBm0GSgY3BkMGagZKBkMGZQZqBkMGZQZDBn0GagZlBnQGSgZqBm0GbQZqBrIGwQaEBpMGhAaQBpMGkAaRBpIGkAaSBpMGlwaZBqAGoAahBqUGpQbBBqAGwQalBrIGfQbBBnQGdAbBBrIGdAayBmoGdAZlBn0GwQZ9BoQGlwagBsEGlwbBBpMG4wbrBvYG6wbvBvMG6wbzBvYGCgf2BvsG+wb2BvMG8wbvBgEH8wYBB/sGAQc8B/sGHAcWBwoHFgccByEHHAcKB00HPAcKB/sGCgc8B00HTQdRBxwHVgd0B1EHHAdRB3QHHAd0ByEHIQd0B2QHZAd0B6MSdAeAB6MSgAd0B30HdAdWB30HgAd9B4oHmgeKB5UHigeaB4AHyQeAB5oHgAfJB6MS3QcXCO0HIgjtBxcI7QciCPYHMgj2ByII3QeaBxcI3QejEskH3QfJB5oHmgcVCBcIFQiaBxIIEgiaB5UHEgiVBxAIEggTCBUIIggXCBsIHAgbCB0IIwgiCCEIKwgjCCoIKwgyCCMIIwgyCCIIMgg3CGYINwgyCCsIMghHCPYH4wgyCGYI4whmCG4I1QhuCHQIewiBCJQIlAiBCI0IjQihCJQIpwiUCKEIoQiNCJ0IpwihCDoQlAinCL0IlAi2CHsIyQgACdUIAAkDCdUIyQjVCLYIyQi2CL0IvQi2CJQItgjVCHsIewjVCHQIbgjVCOMI9wgyCOMI4wjVCAMJ4wgDCfcI9wgDCQAJDQkOCQ8JEAkVCRIJEgkVCRQJLAkpCR0JLAkjCSkJIwkkCScJIwknCSkJMwksCTQJNAksCTcJLAlHCUYJRglHCUsJTwksCVQJXAleCVoJXAlaCVsJVAmdCV4JXgmdCZoJnQlUCXwJfAlUCSwJnQl8CZIJmgmoCbYJqAmtCbIJsgm2CagJugm4CbsJvwm8Cc8Jzwm8CcgJyAnpCc8J4gncCdQJ3AniCeEJ4QniCeMJ5wnUCc8J5wnPCekJ7AnrCe0J9An3CfgJ1AncCQcK1AkLCgwKDgoLCtQJDgrUCQcKDgoHChIKBwoXChIKDApHChsKGwpHCi4KGwouCiYKLgpHCkEKQgpBCkcKRwpJCkoKSgpJCkwKTApJCk0KSgpMCk4KXApdCl4KXwpgCmEKYgpjCmQKPwVMBVYFjgM/BVYFfAp0CncKjgN0CnwKfgp/CoEKjArGCp8KjAqfCpkKjAqZCpoKxgqMCqMK/gqnCiAL/gqjCqcKowr+CsYK/grBCsYKnwrGCsEKygqfCs4KzgqfCsEKCQPbCt4K7grbCtYK7grnCtsK5wruCukKIAunChELIAsbC/4KIAsRC0MLQws+CyALMgs+CzkLIAs+CzILIAsyCxsLPgtDC0QLSAtJC0sLUQtNC1ALUQtTC1ULVQtWC1ELUQtWC00LSQtNC0sLSwtNC2sLawtNC1YLawtnC3cLZwtrC1YLawvEC0sLawt3C8QLmwuBC4wLmAubC5cLlwubC4wLlwuMC48LgQubC2QRgQtkEboLvQt3C4ELvQuBC7oLxAt3C70L3Au9C7oLvQvcC8QLxAvcC+AL3Au6C9gLugtkEdgL3AvfC+AL4AviC8QL7AtLC8QL7AvEC+ILGgwCDCsMKwwCDNsQ5gwCDPkM+QwCDBoMGgwrDCYMQQwmDCsMKwzbEEcMKwxHDEEMxgxBDEcMxgxHDE4MWAxzDIgMkAxzDIAMcwyQDIgMoQyIDJAMswy5DMYMxgy5DEEMxgxODFIMswzGDNQM1AzGDFIM1AxSDFgM1AxYDIgMoQyzDIgMiAyzDNQMAQ0bEA4NAQ0ODQgNCA0ODRQNFA0ODRsNFA0bDRoNHg0xDTQNHg0nDSsNMQ0eDSsNNA0xDTkNOQ0xDSsNRg0/DUoNSg0/DUkNSg1ODVQNSg1UDUYNXw1GDVQNYQ1fDVQNZQ1mDWENZQ1hDWkNbA1pDWENbg1xDXoNeg1xDXYNbg16DY4Neg12DY4Njg12DZsNjg2bDbgNuA2bDaMNsA21DbgNuA2jDasNuA2rDbAN0w3fDcYN0w3vDd8N7w3TDfcNDg73DRIOPg4SDvcNNg4cDiQOPg4oDl4OKA4+DjYOKA42DiQOHA42DgEONg7TDQEO0w02DvcN9w02Dj4OEg4+DqgQqBBVDswOXg5VDqgQXg6oED4OVQ5eDm4Obg5eDmoObg5qDnUOdQ57Dp8OkA57DoYOew6QDp8OkA6GDmgRkA65Dp8Onw65DqwOnw6sDnUOdQ60Dm4OrA60DnUOug6sDrkOtA6sDsEOwQ6sDroOwQ66DsAOxg5uDrQOxg60DsEOzA5VDm4OOQ0rDT8NPw0rDdcOPw3XDtQOTg3XDisN5A4PDwUP5A4FD/gO+A4FD/0OBQ8gD/0OBQ8XDyAPEA8FDw8PBQ8QDxMPBQ8TD0MQIA8XDy4PIA8uDycPNg8uD0IQQhAuD0MQQhBRDzYPQw82D1EPRhBkD1EPZA9vD1EPQw9RD3gPeA9RD28PkQ9vD2QPkQ9kD4EPbw+RD3gPmA94D5EPCRGYD/wQpw+YD5EPpw+RD7APsA+1D6cPxQ+1D8MPww+1D8wPARHDD8wPARHMDxgRGBHMD9cPGBHXD/wP1w/2D/wPCRAMEPYP9g8MEPwP/A8MEA4QEhATEBQQFRAWEBkQHxAeEBsQIBAvEJ0InQgvEKEIoQgvEDoQKRAvECAQQhBDEBMPQhATD1EPSBBGEFEPSBBRDxMPThBUEFsQVBBOEEsQVBBWEFsQWxBWEF4QthCHEGMQthDMEIcQjhCHEKIQmxCOEKQQpBCOEKIQpBCiEKcQqBCtEBIOzBC2ENIQ3xDyEOoQ3xDqEO8QmA/6EPwQ/BD6EMMPARH8EMMPCREBERgR/BABEQkRGBESEQkRGBH8D0ERGBFBERIRORESEUERORFBEUwRQRFdEUwRWxFMEV0RuQ6QDmgRbhFoEYERaBGGDoERjhGVEZMRkxGVEZQRlxGVEY4RlxGOEW4RbhGBEZcRhg6zEbQRgRG0EZcRtBGBEYYO4BHXEesR6xHnEeoR6hHnEegR6BHnEekR1xHnEesR5xHXEfYR9xH4EfkR+RH4EfoR+xH8Ef0R/hH/EQASARICEgMSBBIFEgYSBxIIEgoSExIREg8SDBIbEhwSDBIcEh4SHhIcEh8SHhKGEg8SHhIPEgwSDxI0EhMSExI0EjkSNBIPEpQSlBIPEoYSExI5EjoSTBI5EjQSORJMEnYSdhJ/EzkSWBJ/E3YSTBJrEnYSXRJYEnYSXRJ2EmYSZhJ2EmgSaBJ2EmsSfBJ9En4SfhJ9En8SlBKFEooSlBKKEosShRKUEoYSlhKXEpgSmBKXEpkSpRKmEqcSqBKpEqoSqxKsEq0SrhKvErASsRKyErMStBK1ErYStxK4ErkSuhK7ErwSkxO+Er8SkxO/EsMSkxPDEsISkxPCEssSyxLCEsYS1hLTEssS1hLLEt0S3RLLEtwS1hLdEuIS1hLiEuMS4xLnEvES8RLnEgMT4xLxEtYS/BLxEgATABPxEgMTABMDEwYTBhMHEwATABMHEwwTDBMHEwkTDhMPExkjGSMPExITGSMSExcTGSMXExgTGSMYExkTGSMbEx4jHiMbEx8THxMkEywTLBMkEyUTPRM4E1ITPRNME0ETnhNDE0wTTBNDE0ETTBM9E1ITUhM4EzETJRMxEywTJRNXE1gTJRNdEzETMRNdE1ITUhNdE1wTXRMlE14TUhNcE18TUhNfE2ETUhNhE2ITYxNkE2UTZhNnE2gTMgj3CEcIbRNuE28TexN+E30TjxOTE8sSkxOPE5YTlhOoE5MTqBOWE54TqBOeE0wTrhOwE7sTvhO7E7ATwhO+E7ATwhPKE74TvhPKE80TvhPNE88TvhPPE9QT1BPnE+sT5xPUE+AT4BPUE88T4BPhE+IT4BPiE+cT5xPiE+QT5xPkEwEU8xPwE+sT6xPnEwUU5xMBFAUU8xPrEwUUCRTzEwgUCBTzEwUUARQDFAQUBhQFFAcUKxQVFAoUChQhFCsUFRQrFDwUFRQ5FDgUORQVFDwURxQ8FEUURRQ8FEQURBQ8FEIUQhQ8FEMUPBRHFFoUPBRaFGQUWxReFGMUWxRjFGQUWxRkFFoUbxRsFI8UaBRsFGsUbxSPFHQUdBSCFH0UdBR9FHsUfRR+FH8UhBSCFJgUmBSCFHQUdBSPFJAUdBSQFJMUdBSTFJgUoBShFKIUoxSkFKUUphSnFKgUqBSnFKkUzBSuFM8UvxSuFMIUrhS/FMUUrhTFFM8UzxTFFNEUzBTPFM4U1RThFN4U4RTjFN4U6hTuFOwU+hT0FPwUABX9FNUU1RT9FOoU6hT9FPwU/BT0FO4U/BTuFOoUBhUNFQ4VIxUGFQ4VIxUOFRwVIxUcFSEVLxVEFSgVKBVEFVgVXRU4FSgVXRUoFVgVRBVPFVgVTxVEFVYVTxVWFVcVWBVPFVkVXRVYFV4VaRVsFW0VaRVtFWMVdRVjFW0VexV8FX0VgRWIFZwVlhWBFZwVgRWWFZkVgRWZFZgVgRWYFZoVnhWcFYgVnxWeFYgVohWfFYgVpBWpFYcWhxapFa0VthW0FcAVthXAFcEVwBW0FbIVshWtFb0VshW9FcAVwhXDFcQVxRXGFccV3BXPFf4V+RXPFfMVzBXwFc8VzxXwFfMV9RXzFfcV9RX3FfgV+RUDFs8VzxUDFv4VBRYGFggWCRYIFgoWCxYKFgwWDhYeFhEWFxYUFjMWMxYUFjEWFBYRFj4WPhYRFh4WHhYOFiAWIBYOFiEWHhYgFiwWPhYeFiwWKRY+FioWKhY+FisWKxY+FiwWPhY8FhQWFBY8FjEWNRYxFjwWMRY1FjYWORY8FjoWPxZAFkEWPxZBFkMWURZQFmcWURZnFlUWVRZnFlwWXBZZFmAWYBZnFmsWZxZQFkcWZxZHFmsWaxZtFm8WYBZrFnQWYBZ0FnUWghZrFkcWghZHFoEWRxZ9FoEWhBaFFoYWhxatFYsWhxaLFo0WixatFYwWjhaPFpAWkBaPFpEWkhaTFpkWmRaTFpwWnRaeFqEWohajFqQWpRamFqcWqhaoFqsWsxawFrEWsRawFrIWsxaxFrkWsxa5FrUWtRa5Fr0WvRa5FrwWvxbAFsEWwhbDFsQWxhbHFjwZPBnHFs0W1xbVFtgW1RY8Gd8W1RbfFtsW3xbgFtsW5RbbFuYW5RbmFucW7BbbFuAW7BbgFu0W7hbvFvAW9hb3FvsW9hb7FgIX9hYCF/4WGRcCFyAXIBcCFxAXAhdbFxEXAhcRFxAXGxcZFyAXIBckFykXIBcpFzoXIBcyFzAXMhcgFzoXMxcyFzQXMhc6FzUXNRc6Fz8XOhcpFz8XPxcpFz0XPxc9Fz4X+xZbFwIXWxf7FkYXaBdpF2oXchd1F30XfRd1F4IXghd1F3oXeheFF4EXeheBF4IXhxeNF4kXjReHF4sXkheNF5UXlReNF4sXlReLF5MXlReTF5QXlxeaF50XoBehF6IXoxekF6UXqReqF6sXrBetF64XsxfDF7AXsBe/F7wXwxe/F7AXxRfGF8cXyxfMF80XzhfPF9AXxQHOAbYB2BfZF9oX2xfcF90X3hffF+AX4BffF+IX4hffF+UX4hflF+QX5BflF+cX5xflF+kX5xfpF+oX5xfqF+sX5xfrF+wX9xf4F/EX8Rf4FwcY8RcHGP4X+BcDGAgY+BcIGAcYAxgLGA0YAxgNGA8YDxgNGBAYERgSGBMYGxglGCQYKxglGBsYKxioGO8asxioGCsYKxg7GLMYSxg7GCsYKxgbGEYYKxhGGEsYOxhLGE4YZBhfGGgYZBhoGGwYzBhXGF8YzBhfGGQYbBiDGIoYihiDGIkYihiMGGwYjBiQGJEYmBiZGMwYmBjMGJYYlhjMGJQYmRilGKYYmRimGLMYmRizGMwYqBizGKYYqBiwGO8aZBhsGIwYjBiUGMwYsxg7GMwYjBjMGGQY7hjhGOQY7hjkGOgY7hjoGOwY8xj0GPUY9hj3GPgY+Rj6GPsY/xgAGQEZAhkDGQQZGBkGGQsZGxkSGQYZGxkGGRgZGBkZGRoZIhkjGSoZKhkjGSYZIhkqGRsZGxkqGRIZOBk8GT8ZSRlAGUQZSRlEGUoZThlRGVAZVxlVGVgZYRlvGWsZYRlrGWkZYRlpGWgZbxmQGmsZaxmQGowaaxmMGm0ZbRmMGnQZehl0GYwaehmMGo8ZehmPGYsZehmLGXwZfBmLGYUZfBmFGYgZixmPGYwZlRmWGZcZmBmZGZoZrRm3GaYZphm3GacZphmnGagZ0RmtGbIZrRnRGbgZrRm4GbcZuBnRGbwZvBnRGb0ZvRnRGcAZwRnAGdAZ0BnAGdEZ0RmyGcgZ0RnIGckZzRnJGcsZzRnLGcwZyRnNGdAZ0BnRGckZ0xnBGdAZwRnTGdUZ1RnTGdsZ3BndGd4Z3hndGd8Z4BnhGeIZ4xnkGeUZ5hnnGegZ8BnxGfQZ+xn8Gf0Z+xn9GfAZ8Bn9GQAa8BkAGgMaChoHGgwaDBoHGg0aHBoUGhcaFBocGhIaHBojGiQaJBolGjEaJBoxGhwaMRolGigaMRooGi8aMRovGjIaMhovGjAaMhozGjQaMRoyGjYaMRo2GjgaEhocGjEaEhoxGjgaEho4GhAaWRo4GkEaWRpBGkIaWRpCGkMaWRpDGkUaWRoKGjgaOBoKGhAaEBoKGg8aDxoKGgwaRRpWGlkaVhpFGlUaVRpFGlMaVhpVGlcaXBpkGmEaYRpkGmAaYBpkGmMaaRpnGmwabBpuGmkacBpxGnMaeBp5Gnoaexp8Gn0afhp/GoAabxmEGoUakxqSGpQalRqWGpcamBqZGpoamxqcGp0anhqfGqAaoRqiGqMapBqlGqYapxqoGqoarBquGq8arBqvGrQatBqvGrUathq1Gq8athqvGrgayBq9Gr4avRrIGr8ayBrCGsMayBrHGsYazBrNGs4a0xrVGtYa0xrWGtga2BrdGtMa0xrdGtsa3hrsGuga3hroGuUa5RroGuYa5hroGuca6RroGuwa7BrtGuka8hrzGvQa+xr8Gv4aChsEG2EZChthGWgZGhsQGxQbGhsUGxYbGhsmGyEbGhshGxAbIhshGyYbLRsmGzMbMxsmGy4bSRtAGzsbQBtJG0YbRhtJG1EbRhtRG04bUhtTG1QbVRtWG1cbWBtZG1obWxtcG10bZBttG14bXhttG2gbaBttG2obcRtyG3MbcxtyG3QbdRt2G3cbeBt5G3obfht/G4AbgRuCG4MbkRuYG5cbnBuYG6wbnBusG70bvRusG6sbvRurG64brhuvG70bvRuvG7cbtxuvG7Ubtxu1G7Ybtxu8G70b3Bu9G8UbzhvIG88bzxvIG70bvRvIG8Ub1hvYG9wb1hvcG8Ub4xvkG+Ub4xvlG+Yb5xvoG+kb6hvrG+4b6hvuG+0b7xvwG/Eb9xv/Gw4cDBwOHP8b/xsEHAkcCRwMHP8bDxwQHBIcEhwQHBMcDxwSHEEcQRwSHBccFxwdHCEcIRwdHBscGxwdHBwcIRwlHBccJRwhHCscKxwsHCUcFxwlHDscOxxIHEEcOxxBHBccRBxBHEgcSBxNHFAcSBxQHEQcWBxUHGQcZBxiHFgccxx5HGscaxx5HGwcfhx/HIAcgBx/HIEcghyDHIUcjByHHJQclRyUHIccnRyYHJ8cnRykHJgcmBykHOYc5hykHLQctBykHLMctBzJHcAcXh3AHMccXh3HHM0ctBzAHOYc5hzAHNMc1hzTHNcc0xzWHN8c3xzgHOYc0xzfHOYc6BzqHPQc9BzqHPgc+hz0HPgc9Bz6HAAdAB36HB0dAB0IHQcdCh0IHQsdCx0IHQAdCx0AHR0dHR0QHRcdHR0XHRgdIh0LHScdCx0dHScdHR0rHScdJx0rHSwdJx0sHTMdMx0sHS8dQh04HUMdQh1DHUEdUh1UHUUdRR1RHVIdVB1SHVMdVx1YHVkdWh1bHVwdZR1mHWcdaB11HXAdfB1wHX0dfR1wHXUdfR11HYAdhh2HHZQdlB2HHZEdlB2YHZkdmB2UHZodmh2UHZEdkR2dHZodJRwsHDscoB2hHaIdox2kHaUdqx2mHakdqx2pHa4dqx2uHbAdsB2uHa0dsB2tHbEdsB2xHbMdqR2mHbYdth2mHbcdtx2mHbgdph28Hb4dph2+Hb8dvx2+HcAdwB2+HcEdwR2+HcMdxB3FHcYdyR3SHcAc0R3SHckd0x3UHdUd1h3XHdgd3B3ZHaMe7h3cHawerB7cHaMe8x30HfUd8x31Hdwd8x3cHe4d+x0MHg4e+x0OHvodkx4FHvodkx76HQ4eDh4THpMekx4THhgeHR4hHn0efR4hHiIefR4iHnQeXR4iHjUeNR43HjoeSh5EHkYeRB5KHjoeVB5gHl0eVB5dHk0eVB5NHlEeTR5dHjoeOh5dHjUeYB5nHl0edB5nHnIedB5yHnseIh5dHnQedB5dHmceex59HnQeHR59HhgefR57HoYehh57HgUefR6GHhgeGB6GHpMekx6GHgUenB6WHp0enR6WHp4enh6WHp8eoB6hHqIerB6jHrwewx68Hswewx7MHvEe8R7MHtgewx6sHrwe5x6sHsMe8R7qHuce8R7nHsMe6h7xHgEfAR/xHtgeAR/YHv4eAR8WHwUfAR8FH+oeBh8FHwsfCx8FHxYfBh8LHwwfBh8MHwkfFB8QHw0fFh8NHwsfAR/+Hh8fAR8fHxYfHx8mHxYfFh8mHw0fDR8mHxQfKh80H0AfOR9OHzQfQB9OH1cfTh9AHzQfOR9LH04fSx9fH3EfVx9OH24fTh9LH3EfTh9xH24fcR9fH3sfcR97H24fbh97H3cfXx+AH3sfdx97H44fjh97H4AfkR+OH58fnx+OH4AfgB+ZH58fnx+ZH5wfPiCqH5EfNiCRH58frh+fH5wfrh+cH54ftB+2H7cftB+3H7sfvh/AH98fvB++Hy4gvB8uILsfux8uILQfyx++H98f6h/sH98f3x/xH8sf8R/fHyEkJSTxHyEkJSQOIP8fAiAOIMsfyx8uIL4fLiDLHw4gEyAuIA4gLiATIBUgJyAVICEgtB8uIJ4fLiAVICcgLiAnIDYgNiCuHy4gLiCuH54frh82IJ8fQyBLIEggQyBIIEkgTSBLIE4gSyBNIFAgSyBQIFEgUSBUIFUgVCBRIFYgViBRIFcgWCBZIFogWyBcIF0goSBlIF8goSBfIGggaCBvIKAgaCCgIKEgoCBvIMUgxSBvIHsgjiB7IIAgjiCAIIMgjiCDIIQgjiCEIIggiCCEIIYgiCCGIIcgjiCIIJMgkyCIIIogpiBlIKEgqyCmIKEgqyChIKAgqyCgILMgsyCgIMUgsyDFILkguSCOIL4gviCOIMEgwSCOIJMgjiC5IHsgeyC5IMUgyCDQIM8g5CDYIN4g2CDIINMg0yDIIM8gyCDYIOQgDiHrIOQg5CDeIA4h3iD1IA4hDiH1IBIhEiH1IPggFiEAITAhFiEwIRghACEWIfgg+CAWIRIh6yAOIQ8hDyEOIRIhEiEWIR0hHSEWISchJCEWIRghFiEkISUhFiElISchJyElISghJSEkIRghJSEYITIhMiEYITAhJSEyISghKCEyIW8hMiE8IUYhRiE8IUUhRSE8IUAhRSFAIUQhRCFAIUMhRiHEMTIhaCFZIVEhUSEoIW8haCFRIW8hpSFoIW8hpSGRIX0hfSGIIYUhfSGRIYghbyEyIcQxxDHDMW8hbyHDMdchbyHXIaUhuSGlIcIhyyHCIfkh+SHCIaUh3SHhIaUh3SGlIdkh2SGlIdgh2CGlIdch2SHeId0h7CHpIU414SH5IaUhyyH5IfshyyH7If4h/iH7IQIiAiIHIv4hByICIgsiDCINIg4iDyIQIhEiEiITIhQiFSIWIiMiIyIWIh0iIyIoIiciLCItIjMiMyItIigiMyIoIiMiNSIzIjYiNiIzIiMiRCJAIkYiRiJAIlkiTSJGIlAifiJQInoieiJQIkYieiJGIncidyJGIlkiXSJZIkAiXSJfIlkiWSJfImQiayJ3ImQidyJZImQifiJ6In0ifSJ6IoEihSKBIooilSKKInoieiKKIoEieiJ3IpUilSJ3ImsilSJrIp8iiiKVIp8iuSKwIqkiuSKpIrYiuSK2IrwixiLKIrkixiK5IrwisCK5IsoisCJ4JNgisCLYIqkieCSwIsoieCTKIookiiTKIvsi+yLKIsYiAiP9IgMjAyP9IgQj/SICIwwjDSMOIw8j/BIAE/4SHiMfEywTHiMsEykTABMZI/4SGSMAEw4TDhMAEwwTJyMoIykjKiMrIywjLSMuIy8jSSNBI04jXSOOI1wjXyNcI3IjXyNyI2MjYyNyI2UjiSNlI3IjiSOKI30jiSN9I2UjfSOKI4EjgCOBI4ojgCOKI4cjkCOOI10jkCNdI1QjVCOYI5AjmCNUI5ojmiNUI04joSOaI04jQSOhI04joSNBIzsjOyM2I8AjOyPAI6EjvyPAIzYjvyM2I70jNiMxI8QjNiPEI70jvSPEI74jviPEI8cjxyPEI8kjhRvsI5Eb7COFG+Ej4SPiI+wj7CPzI5EbkRvzI5gb+yP8I/0j/SP8I/4jAiQDJAQkBSQGJAckCSQPJBQkDyQlJBQkFCQlJCEkFCQhJB4kISQbJB4kDyQrJCwkCSQrJA8kMCQxJDIkNiQ3JDgkOSQ6JDskPCQ9JD4kPyRAJEEk2CJIJE0kTSRIJE8kSCTYIngkhiRPJEgkhiRIJHgkTySGJIIkgiSGJIokeCSKJIYkqiSUJKIkqiSiJKckpSSiJKMkoySiJKQkoiSlJKckpySoJKoklCSqJLQklCS0JJIksSSSJLQksSS0JPQkqiSoJMUkqiTJJMgkqiTIJNgk2CT6JKokqiT6JLQktCT6JPYktCT2JPQk+iTYJNck+iTXJNkk+iTZJNsk+iTbJN8k3yTjJOYk3yTmJPok+iTmJPEk+iTxJPYk9iTxJPQk/CT9JP4k/yQAJQElzBg7GE4YzBhOGFcYBCUFJQYlByUIJQklCiULJQwlDSUOJQ8lECURJRIlEyUUJRYlEyUWJRclGCUZJRslKiUmJSklMCUyJT8lMCU/JSwlLCU/JSolKiU/JSYlRSUmJUQlRCUmJT8lPyVHJUQlRyU/JU0lWSVuJWYlZiVuJWglZiVoJWclaCVpJWolbiVZJXEvcS9ZJYwljCVZJU4lfiVOJU0lfiVNJT8lfiU/JTIleyUyJXwlMiV7JX4lTiV+JYQlhCWMJU4llyWMJYQlqCWXJZMlkyWfJaAlkyWgJaElqCWTJaQlqCWkJaslqCWrJa0lqCWtJbMltSW2JbcluCW5JboluiW5Jb0luiW9Jb4luSXBJcQluSXEJcMlxSXEJcEl3yXZJdcl1yXZJdol3yXXJeEl4SXXJeIl4yXkJeUl7CXtJe4l7yXwJfEl8SXwJfMl+iX5Jfsl/yUAJgEmAiYDJgQmBSYGJgcmCCYJJgomCyYMJg0mFyYRJh8mJiYXJh8mLSYrJjAmLSYwJi8mMCYrJjEmLyYwJjImMyY0JjUmNiY3JjgmOSY6JjsmPCZSJkkmPCZJJkImQiZJJkcmTiZJJlImXiZcJl8mZiZgJmcmbyY5LWkmeSZpJnomeiZpJjktfyY5LTotfyY6LZMmfyaTJoMmgyaTJoYmiyaGJpUmhiaTJpUmmiaVJp4mlSaaJosmoyaeJqQmpCaeJpUmpCaVJpMmkyY6LaQmpCY6Lb8xsyajJucmsybnJrcmtybnJrgmuCbnJrom4ibnJqMm4iajJtIm0iajJqQm0iakJr8x0ia/McgmzybSJtwmzybcJuUm3CbSJsgmyCbZJtwm4iblJugm4iboJucmuibnJuom6ybsJu0m7ibyJvEm8yb0JvUm8yb1JvYm9yb4Jvkm/ib7JgEnASf7JgYnBif7JgUnCScPJxEnCScRJw0nEScPJxMnOSccJxgnJScfJyQnJCcfJycnJCcnJygnKCcnJysnKCcrJyonJycfJzwnPCcfJzknOSdMJ0QnOSdEJzwnRCdGJ0cnRydGJ0knRidEJ0wnTCc5J00nTidPJ1AnWCdZJ1onWydcJ10nXidfJ2AnYSdiJ2MnZCdlJ2YnaSdqJ2snbCdtJ24nbydwJ3Endid6J3knfid/J4AngCd/J4EngCeBJ4InpyeLJ5UnpCeVJ5InmieSJ5UnmieVJ5cnmieXJ5gnkieaJ5wnnCeaJ50nkiecJ7EnkiexJ60nkietJ6QnpCenJ5UnsSecJ7Qn2CfZJ9on2ifZJ9sn8yfuJ/Un9SfuJ+kn9yf1J+kn9yfpJ+gn+if4J/snxijFKMsoyyjFKMkoyyjJKMooyijJKMwonSmeKbgpnim6Kbgp6ynqKewp7CnxKesp8SnyKfMpASoAKgIqASoCKgMqGioXKhsqGiobKhwqZSpTKlYqZSpWKl0qZiplKnsqZip7KmgqcypwKr4qgSplKl0qgSqIKqkqgSqpKmUqiCqBKo8qiCqPKpEqkSqZKogqqSqIKpkqnCqRKp0qkSqcKp4qkSqeKpkqniqcKp8qnyqcKqAqoCqcKqEqmSqeKqMqmSrCKqkqqSp7KmUqeyqpKnAquyq+KsIqmSqjKsIqwiqjKrsqcCrCKr4qcCqpKsIqAysEKwUrCysfKworFSsZKxMrEysZK0IrEytCKwsrEysLKw8rKCsxKzArMCsxKzUrMSsoKx8rHysLK0IrHytCKzErMStCKzUrQisZKxgrQisYK0YrhiuQK44rlyuQK4YrlyukK58rnyukK6ArpCuvK6ArrSugK68rryukK7QrtCukK5cruyu5K8sruyvLK8QrxCvLK8YruSu3K8sryyu3K7Qryyu0K5cryyuXK4YrhivGK8sr2SvaK9sr6yvpKxUsFSzpK+Yr+Cv2K/or+iv9K/gr/Sv/Kwss/SsLLPgrCywZLPgr9Cv4Kxks9CsZLOYr5isZLBcs5isXLBUsFSwXLBYsKSwqLCssLCwtLC4sLywwLDEsPCxGLDQsRixcLEksSSxcLFMsUyxcLFcsXixcLEYsXixGLDwsXiw8LF8sXixlLGksaSxlLG0sbSxlLO4uXCxtLFcsbSx0LFcsdSx3LHQsdCx3LIEsdCyBLFcsVyyBLHwsfCyBLIAsgiyDLIQspCyJLKAsiSyVLJQslSyJLKQslSykLJkspCygLKEsmSykLKgsmSyoLKsspCyxLLIspCyyLKgstyy4LLksuiy7LLwsvSy+LL8sxSzELMMsxCzFLMYsxCzGLMcszCzNLM8szCzPLNAs0CzPLNEs7SzhLNks2SzhLNYs2SzWLNcs7SzZLOcs5yzZLOgs6CzZLOos6SzoLOos6SzqLOss7CztLO4s+Sz6LPssAS0GLQQtBi0JLQQtDC0JLQ8tDy0JLREtDy0RLRAtEC0RLRMtEy0RLRUtFS0RLRYtFy0VLRgtFS0WLRotGi0WLR8tGi0fLR0tHS0fLR4tTC0pLUQtTC06LSktKS06LSUtJS06LTktTC1ELUktUS1SLVMtVC1VLVYtXC1dLV4tXy1gLWEtYi1jLWQtZi1nLWgtZy1mLWktai1rLWwtbS1uLXMtcy1uLXEtcy11LW0tdy11LXMtcy15LXctfS2BLYItfS2CLYMtfS2DLYUthi2HLYgtiS2KLYstqi2VLY0tqi2NLY4tji2cLaAtji2gLZ8tji2fLaEtji2hLaotqi2hLaYtqi2mLbktlS2qLasttC2xLaotti20Laotti2qLbktti25Lbgtqi3ALcYtxi3ILaotwC2qLbEt1S3RLdgt0S3VLfAt0S3wLeEt0S3hLeYt8C3sLeEt4S3lLeYt5S3hLeQt5C3hLect5y3hLekt6S3hLewtKTHwLf4tAi4pMf4tAS4CLv4t/i3wLQsuDi4MLg8uEC4RLhIuFS4ULh8uFS4fLhouGi4fLhsuHy4hLhsuKS4sLjEuKS4xLkcuLC51LnIuLC5yLjEuRy4xLkwuRy5MLk0uxjFMLjEuMS5yLoAuMS6ALl4uMS5eLsYxXy5eLoAuXy6ALmEuZC5hLmUuZy5lLoAugC5lLmEueC5yLnUugC54LoYueC6ALnIuZy6ALoYujC6KLo0uji6PLpAumi6VLp0umi6dLp8umi6fLqIuoy6mLqguqC6mLqkury6rLrQuty69Lrsuty67Lssuty7LLsQuxC7LLsYuzC7NLs4uzy7QLtEu0y7ULtYu0y7WLt8u3y7WLuEu3y7hLuQu5S7mLugu6S7sLusuAi/4LvEu8S4DLwIvCS8DL/EuCS/xLg8vDy8QLxkvDy8ZLxUvDy8VLwkvCS8VLxovFS8ZLxcvFS8XLxgvCS8aLxsvCS8bLxwvIS8iLycvMy8wLzEvMy8xLzIvNC81LzYvNy84LzkvQi8+L0AvQi9AL2EvYS9RL0wvUi9RL5cllyVRL2EvjCWXJWEvYS9kL4wlZC9nL4wlZy9xL4wlcS9nL7AvbiVxL4kvsC+AL3EvcS+AL4kviS+LL48viy+JL5Qviy+AL60vgC+wL60vrS91Np0vrS+dL4sviy+dL4c2dTaHNp0vsi+wL7MvuC+1L2cvZy+1L7AvuC9nL7wvvC9nL8AvwC9nL8Ivwi9nL78vwC/CL8MvwC/DL8QvxS/GL8cvxS/HL+Ev0C/hL9Ev4S/QL9Iv0i/YL9sv0i/bL90v3S/bL94v0i/dL+Ev5S/hL90v5S/dL98v5S/wL+Ev8C/lL+gv4S/wL8Uv8C/oL+sv8S/yL/Mv8y/yL/Qv+y/8L/0v/i//LwAwATACMAMwCTAZMBIwEjBHMBUwRzASMBkwbDAJMCQwKzAkMC4wNDAuMDUwNDA2MDkwNDA5MC4wLjA5MCswJDArMGwwFTBHMFIwXDBSMFUwcTBcMFUwcTBVMBkwRzBVMFIwRzAZMFUwbDAZMAkwbDArMDkwbDA5MBkwGTA5MHEwXDBxMDkwXDA5MHYwOTA2MHswfDB9MH4whDCLMIIwhDCCMH8wiTCCMIswjDCNMI4wjzCQMJEwkzCXMKAwkzCgMKEwpzCpMKEwoTCpMKwwtTC3MJMwtTCTMKEwtzC9MLwwvTC3ML8wvzC3MMEwwTDGMMQwwTDEML8w2zDEMNIwzzDEMNAw2zDSMNYw2zDiMMQw4jDbMOYw4jDmMPsw8TDtMPsw8TD7MPQw/jD0MPswATH+MAAxCDELMdkw2TALMdswCzEIMQMxCzEDMQ4xFjEXMRgxGTEaMRsxGzEaMRwxHTEeMR8xITEpMS4xITEuMSwxLjEpMTMxODE1MTYxTzE4MUAxTzFAMUMxQzFAMUgxQzFIMUcxQzFHMUkxTzFDMUsxUTFPMUsxUTFLMVMxUTFTMVoxVjFRMVoxVjFaMVgxWzFcMV0xZjFnMWgxaTFqMWsxbDFtMW4xcTFwMXIxczF0MXUxdjF3MXgxfzGAMYExgjGDMYQxhTGGMYcxkjGRMYkxkjGJMZQxmDGZMZoxqTGmMbIxpjGpMaoxqTGyMa8xsjG0MbYxsjG2Ma0xyDHLMcoxzDHNMc4x0THPMdIx4THrMeMx4zHrMeQx6zEBMu4x7jEBMvMx+DHzMfkx+THzMf4x+TH+Mf0xATLrMeExATLhMQIyAjLhMdwxAjLcMdQxAjLUMQcyAjIHMgYyAjIGMggy8zEBMv4xCjILMgwyFDIVMhYyFzIYMhkyGjIgMiQyJDIqMicyKzIqMjEyMTIqMiQyMTIkMiAyLzIgMjAyIDIvMjEyNTI0MjYyNDI1MjkyNDI5MjoyOzI8Mj0yPjI/MkAyRDJJMkoyRDJKMkIyQjJKMkEyQTJKMk4ySjJXMk4yZjJiMmkyaTJiMmgybTJrMm4ycDJxMnIyczJ0MnUydjJ3MngyfDKGMoAyjDKAMoYyjDKGMocyhzKGMogyhzKIMokyiTKIMooyjTKOMo8ykDKRMpIylDKVMp0ylDKdMpcylzKdMpsylzKbMpoypjKxMp0ynTKxMq0ynTKtMqwyrjKtMrEytTLjMt4ypjK1MtkypjLZMrEysTKwMq4yvjLKMsMysTK+MrAyGzSxMtky3jLZMrUy7TLeMugy6DLeMuMy7jLvMvAy8TLyMvMy9DL1Mvgy+DL1Mvoy+zL8Mv8yADMBMwIzCjMLMw0zETMTMxozHjMRMxkzGTMRMxozHjMZMxszHjMbMxwzHjMcMx0zIDMhMyUzJTMhMyQzJjMnMzAzMDMnMyszMDMrMywzMDMvMyYzNDM3MzYzODM5MzozRTNGM0czSDNJM0ozUzNUM1UzVjNXM1gzWzNZM1wzYDNhM2IznTJkM2UznTJlM2YznTJmM2cznTJqM2kzajOdMqwyajOsMm0zcTNyM3MzdDN1M3YzdzN4M3kzejN7M3wzfTN+M38zgzOEM4UzhjOHM4gzizOdM5AzizOQM48zkDOdM5IzkjOdM5MzkzOdM5czlzOdM5gzmDOdM5kzmzOdM5wzoDOhM6IzozOkM6Uz9DCoM6ozrjOvM7AzsTOyM7MztDO1M7YztzO4M7kzujO7M7wzvjO/M8MzwzO/M8UzwzPFM8czyDPJM8ozyzPMM80zzjPPM9Az0TPSM9Qz0TPUM9Yz0TPWM9cz1jPUM9kz2TPUM9oz5TPmM+cz7zPyM/Mz7zPzM/Qz8zPyM/Uz9jP3M/gz+DP3M/kz+jP7M/4zWjUDNMoyWjXKMhM0EzTKMr4yDzRaNRM0FTQTNBs0sTIbNBM0sTITNL4yIjQjNCQ0JTQmNCc0KDQpNCo0KzQuNC00NTQ2NDc0ODQ5NDw0QDQ8NFo0PDQ5NEU0RTRMNDw0UDRWNFo0UDRaNEw0TDRaNDw0QDRaNGk0eDRpNH40fjRpNFo0fjRaNFY0VjSLNJA0VjSQNH40kDSVNJg0kDSYNH40fjSYNHg0eDSYNJ40szS3NJ40njSYNLM0mDSVNLM0szSVNME0tzSzNMQ0xDTGNLc0tzTGNMo0yjTGNMs0xjTENNU01TTENME0wTTENLM01TTBNNQ03TTVNNk02TTVNNQ03TTLNMY03TTGNNU05jTfNOw07DT2NOY08TTmNPY0DDXxNA41DjXxNAA1ADXxNPY0BDUONQA1EjUONQQ1EjVHNQ41KTUzNTw1PDUzNTk1OTU6NTw1KTU8NSc1PDVHNRI1PDUSNSc1+SHhIUw1TDXhIewhTDXsIU41YjVjNWQ1ZTVmNWc1aDVpNWo1kTV2NYU1hTV2NXE1hTVxNWs1kTWFNY01djWRNZU1djWVNZY1lTWRNZs1kTWNNZs1mzXlNqY1pjXLNbk1vDW5Neo1vDXqNcY1vDXGNcM1wzXGNcQ1yzXqNbk14DbLNaY1yzXgNtk1yzXZNe41yzXuNeo1xjXqNfA16jXuNfA18DX0NfY18DX2NcY1xjX2Nfk1xjX5Nfo1/DUANgQ2CDYONig2DjYINgQ2BDYANhQ2FjYONhQ2FDYONgQ2DjYWNh42DjYeNiQ2JDYeNiM2DjYkNig2PTYoNiQ2PTYkNiM2YjY9NiM2PTZiNks2TTZPNlM2XDZTNk82ZzZPNk02ZzZNNmI2YjZNNks2YjYjNmQ2YjZkNmY2ZjZcNk82ZjZPNmc2ZjZnNmI2aDZpNmo2fzZ4Nnw2dTZ4Noc2hzZ4No82jzZ4Nn82nzaaNn82fzaaNpY2qTafNqs2qzafNrQ2tDafNn82xDa0Nn82fzZ8NsQ2xDbPNrQ2mzWNNeU25TbiNqY1pjXiNuA26zbiNuU28zbwNu828zbvNvU29TbvNvI2+TbzNvo2+jbzNvs2ETcLNwg3ETcIN/w2CzcRNxM3HTcbNx83HzcbNys3KzcbNyQ3KzcuNx83HzcuNz83Hzc/NzI3Mjc/N2U3MjdlNzs3SDcuN0c3PzcuN0g3PzdIN0o3PzdKN1M3UzdbNz83WzdgN2Q3ZDdgN2I3WzdkN2U3WzdlNz83bjd1N283dTduN3E3fDd1N3E3gzd8N3E3cTeqN4o3cTeKN4M3ijeqN8c4ijfHOOM4oDfHOKo3nDfHOKA3oDeqN6c3sjeqN7E3pzeyN7g3sjenN6o3vzfAN803zTfAN8g3yDfAN8c30TfON9g30TfYN9c32zfcN+M32zfjN/c37DfvN/c39zfvN/E37Df3N+M3+Tf4N/s3+Df5N/w3/Tf+N/83AzgFOA84DzgFOAc4AzgPOA44ETgUOBM4EzgUOBU4FjgXOKA3FjigN6c3HzggOCE4IjgjOCQ4KDgpOCo4KzgsOC04NDgzOD84Pzg4ODs4Ozg4ODw4ODg/OD44Pjg/OEY4PjhGOEc4PjhHOEk4XzhLOFU4bThVOFk4bThZOFw4bThjOFU4VThjOF84YzhwOHE4cDhjOG04azhtOFw4cjhwOG04bTh5OHI4eThtOH84eTh/OHw4fDh/OH44fzhtOGs4aziJOI04aziNOH84kTiSOJM4lDiVOJY4nzieOKA4qjiiOK04rTiiOKU4pjilOKc4pzilOKg4qjitOKw4qjisOK44qjiuOLA4tTi2OLc4uDi5OLo4uzi8OL04wTi/OMI4wji/OMM4ijfjONU43DjVOOM44DjcOOM45jjnOOg46TjqOOs4/jj6OPM4/jjzOAc5BznzOO84CjkLOQw5';

  let THREE = null, full = null, light = null, tried = false;
  let fwd = null, cx = 0, cz = 0, fx = 0, fz = -1, half = 0.8, zoom = 1, step = 1 / 60, pace = 1, frameNo = 0, made = 0, spent = 0, asked = 0, mates = 0;
  const cands = [], heavies = [], live = [], far = [], culled = [], unshaded = [], hidden = [];

  function decode(b64) {
    const bin = atob(b64), n = bin.length >> 1, out = new Uint16Array(n);
    for (let i = 0; i < n; i++) out[i] = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
    return out;
  }

  function lighten(g) {
    if (tried) return light;
    tried = true;
    if (!g || !g.index || g.index.count !== SOURCE || !g.attributes.skinIndex) return null;
    const L = new THREE.BufferGeometry();
    for (const k in g.attributes) L.setAttribute(k, g.attributes[k]);
    L.setIndex(new THREE.BufferAttribute(decode(TABLE), 1));
    L.boundingSphere = g.boundingSphere ? g.boundingSphere.clone() : null;
    L.boundingBox = g.boundingBox ? g.boundingBox.clone() : null;
    full = g; light = L;
    return L;
  }

  function stateOf(ss) {
    let S = ss[0].farFolk;
    if (S) return S;
    S = ss[0].farFolk = { ss, obj: null, bodies: [], d: 0, e: 0, rank: 0, tier: 0, seen: true, light: false, phase: (made++ * 0.618) % 1, at: -9, fresh: true, mate: false, key: 0, beat: false };
    for (const s of ss) { const b = s.model && s.model.getObjectByName('soldierBody'); if (b && b.geometry) S.bodies.push(b); }
    return S;
  }

  function dress(S, on) {
    if (S.light === on) return;
    for (const b of S.bodies) {
      if (!tried) lighten(b.geometry);
      if (!light || (b.geometry !== full && b.geometry !== light)) continue;
      if (!b.boundingSphere) b.computeBoundingSphere();
      b.geometry = on ? light : full;
    }
    S.light = on;
  }

  /** Whether a body that looks `e` metres off should wear the lighter mesh. */
  const choose = (was, e) => (was ? e > HEAVY : e > LIGHT);
  /** How far off a man `d` metres away looks through the sight. */
  const apparent = (d, z) => d / Math.max(1, z || 1);
  const byRank = (a, b) => a.rank - b.rank;
  const byE = (a, b) => a.e - b.e;

  const byKey = (a, b) => a.key - b.key;

  /**
   * Which squads beyond MATE keep their second man. Chosen by true distance alone, so the
   * sight changes nothing. Holders keep their place until the crowd has shifted a good deal.
   */
  function muster() {
    let held = 0;
    for (let i = 0; i < far.length; i++) if (far[i].mate) held++;
    if (far.length <= MATES) {
      for (let i = 0; i < far.length; i++) far[i].mate = true;
      return far.length;
    }
    for (let i = 0; i < far.length; i++) { const S = far[i]; S.key = S.d - (S.mate ? 15 : 0); }
    far.sort(byKey);
    for (let i = 0; i < far.length; i++) {
      const S = far[i], want = i < MATES;
      if (want === S.mate) continue;
      if (want) { if (held < MATES) { S.mate = true; held++; } }
      else if (i >= MATES + 4) { S.mate = false; held--; }
    }
    return held;
  }

  const api = {
    NEAR, MATE, MATES, SPARSE, SLOWEST, SMOOTH, HALFWAY, REACH, BUDGET, LIGHT, HEAVY, FULL, SHADELESS, SOURCE, choose, apparent, decode: () => decode(TABLE),
    off: false,
    stats: { squads: 0, mates: 0, smooth: 0, halfway: 0, light: 0, posed: 0, culled: 0, pace: 1 },

    /** Once a frame, before the squads are placed. */
    frame(three, camera, units, z, dt) {
      THREE = three;
      frameNo++;
      step = dt;
      api.stats.posed = spent; spent = 0;
      live.length = 0;
      if (api.off) return;
      if (!fwd) fwd = new THREE.Vector3();
      camera.getWorldDirection(fwd);
      const fl = Math.hypot(fwd.x, fwd.z) || 1;
      fx = fwd.x / fl; fz = fwd.z / fl; cx = camera.position.x; cz = camera.position.z;
      half = Math.atan(1 / camera.projectionMatrix.elements[0]);
      zoom = Math.max(1, z || 1);
      // Slow the many down together when they ask for more than the budget.
      const want = Math.max(1, Math.min(SLOWEST / SPARSE, asked / BUDGET));
      pace += (want - pace) * Math.min(1, dt * 4);
      asked = 0;
      cands.length = heavies.length = far.length = 0;
      let lights = 0, close = 0;
      for (const v of units.values()) {
        const ss = v.parts && v.parts.soldiers;
        if (!ss || !ss.length || !v.obj.visible) continue;
        const S = stateOf(ss), p = v.obj.position;
        S.obj = v.obj;
        const dx = p.x - cx, dz = p.z - cz, d = (S.d = Math.hypot(dx, dz));
        const ang = Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / (d || 1))));
        const was = S.seen;
        S.seen = d < 8 || ang < half + Math.atan(4 / d) + 0.12;
        if (S.seen && !was) S.fresh = true;
        S.e = apparent(d, zoom);
        live.push(S);
        if (d < MATE) S.mate = true; else if (ss.length > 1) far.push(S);
        if (d < NEAR) close++;
        if (S.seen && d >= NEAR) {
          asked += dt / SPARSE;
          if (zoom > 1.15 && S.e < REACH) {
            const q = ss[0].squadIdle;
            S.rank = S.e * (0.6 + ang / half) * (S.tier === 2 ? 0.75 : S.tier === 1 ? 0.9 : 1) * (q && q.moving ? 0.8 : 1);
            cands.push(S);
          } else S.tier = 0;
        } else S.tier = 0;
        const L = api.heavy ? false : !S.seen && d > 12 ? true : choose(S.light, S.e);
        if (!L && S.e > 12 && S.seen) heavies.push(S);
        else { dress(S, L); if (L) lights++; }
      }
      mates = muster();
      // Fewer when many squads close by already move every frame.
      const room = Math.max(6, SMOOTH - Math.max(0, (close - 8) >> 1));
      if (cands.length > room) cands.sort(byRank);
      for (let i = 0; i < cands.length; i++) cands[i].tier = i < room ? 2 : i < room + HALFWAY ? 1 : 0;
      const cap = api.heavy ? Infinity : FULL / 2;
      if (heavies.length > cap) heavies.sort(byE);
      for (let i = 0; i < heavies.length; i++) { dress(heavies[i], i >= cap); if (i >= cap) lights++; }
      const st = api.stats;
      st.squads = live.length; st.mates = mates; st.smooth = Math.min(room, cands.length); st.halfway = Math.max(0, Math.min(HALFWAY, cands.length - room)); st.light = lights; st.pace = pace;
    },

    /** Whether every man of this squad, `d` metres off, is drawn. */
    whole(ss, d) {
      const on = !api.off;
      if (!!ss[0].farLife !== on) {
        ss[0].farLife = on;
        if (ss[0].at) ss[0].at.x = null;
        if (!on && ss[0].farFolk) { dress(ss[0].farFolk, false); ss[0].farFolk.tier = 0; }
      }
      if (!on) return false;
      const S = stateOf(ss);
      if (d < MATE) return (S.mate = true);
      // Just come into range: take a place if one is free.
      if (frameNo - S.at > 2) { S.mate = mates < MATES; if (S.mate) mates++; }
      return S.mate;
    },

    /** A fallen man may be come upon later, so he keeps every triangle. */
    fallen(s) {
      const S = s.mates && s.mates[0].farFolk;
      if (S) dress(S, false);
    },

    /** Seconds between poses of a squad in state S. */
    every(S, d) {
      if (d < NEAR || S.tier === 2) return 0;
      const q = S.ss[0].squadIdle;
      if (q && q.aside && d < OLD) return 0;
      if (!S.seen) return SLOWEST;
      if (S.tier === 1) return Math.min(SPARSE, (SPARSE / 2) * pace);
      return Math.min(SLOWEST, SPARSE * (d < OLD ? Math.min(pace, 1.5) : pace));
    },

    /** Whether squad view v works out a new pose this frame. v.animAcc holds the time since the last. */
    due(v, d) {
      const ss = v.parts.soldiers, S = stateOf(ss);
      if (frameNo - S.at > 2) {
        S.fresh = true;
        // Come back into range after a while away: take up the stance at once.
        if (S.at > 0 && frameNo - S.at > 90 && d > NEAR && D.FPIdle && D.FPIdle.renew) D.FPIdle.renew(ss, v.obj);
        dress(S, !api.heavy && choose(S.light, apparent(d, zoom)));
      }
      S.at = frameNo;
      const gap = api.every(S, d);
      // Each squad keeps its own beat, so that they do not all fall on one frame.
      const wait = S.beat ? gap : gap * (0.5 + S.phase * 0.5);
      if (S.fresh || gap <= 0 || v.animAcc > wait) {
        if (gap > 0) { S.beat = true; spent++; } else S.beat = false;
        S.fresh = false;
        return true;
      }
      if (S.seen && D.FPIdle && D.FPIdle.carryOn) D.FPIdle.carryOn(ss, v.obj, step);
      return false;
    },

    /** Before a ground-view frame is drawn: leave out distant squads well outside the picture. */
    begin(camera) {
      if (api.off || !fwd) return;
      camera.getWorldDirection(fwd);
      const fl = Math.hypot(fwd.x, fwd.z);
      if (fl < 0.5) return;
      const x = fwd.x / fl, z = fwd.z / fl, c = camera.position, h = Math.atan(1 / camera.projectionMatrix.elements[0]);
      for (let i = 0; i < live.length; i++) {
        const S = live[i], o = S.obj;
        if (!o.visible || S.at !== frameNo) continue;
        const dx = o.position.x - c.x, dz = o.position.z - c.z, d = Math.hypot(dx, dz);
        if (d > SHADOWS + 5) {
          const along = dx * x + dz * z, side = Math.abs(dx * z - dz * x);
          // Outside the wedge of the view, with room for a man who has stepped aside.
          if (side * Math.cos(h) - along * Math.sin(h) > 10) { o.visible = false; culled.push(o); continue; }
        }
        if (apparent(d, zoom) > SHADELESS && !api.shaded) unshaded.push(o);
      }
      api.stats.culled = culled.length;
    },

    /** After that frame. */
    end() {
      for (let i = 0; i < culled.length; i++) { culled[i].visible = true; }
      culled.length = unshaded.length = 0;
    },

    /** Men who stand small on screen are left out of the occlusion pass. */
    occlusion(pass) {
      const hide = pass.overrideVisibility, show = pass.restoreVisibility;
      pass.overrideVisibility = function () {
        for (let i = 0; i < unshaded.length; i++) if (unshaded[i].visible) { unshaded[i].visible = false; hidden.push(unshaded[i]); }
        hide.call(this);
      };
      pass.restoreVisibility = function () {
        show.call(this);
        for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
        hidden.length = 0;
      };
    },
  };
  D.FPFarFolk = api;
})(typeof window !== 'undefined' ? window : globalThis);
