/**
 * The models smart search may run (docs/smart-search.md "Models"): SigLIP 2 by Google (Apache-2.0),
 * as ONNX files, which put a picture and the words that describe it close together. Each is two
 * halves, one for pictures and one for words, fetched once and checked against the checksums here.
 */

export const SMART_SEARCH_MODELS = ["base", "large"] as const;
export type SmartSearchModel = (typeof SMART_SEARCH_MODELS)[number];

export interface ModelFile {
  /** In the repository, and in the folder it is kept in. */
  path: string;
  bytes: number;
  sha256: string;
}

export interface ModelSpec {
  /** Kept with each vector: only vectors of one model can be compared. */
  id: string;
  /** The Hugging Face repository, and the commit its files are read at. */
  repository: string;
  revision: string;
  files: ModelFile[];
  /** The half that reads pictures. Full precision: WebGPU gets half precision wrong, silently. */
  pictures: string;
  /** The half that reads words. */
  text: string;
  /** The square a picture is squashed to, in pixels. */
  side: number;
  /** The numbers in a vector. */
  dimensions: number;
  /**
   * How close a picture and the words have to be to count as a match at all, and how close is as
   * good as it gets (cosines; docs/smart-search.md "Ranking").
   */
  closeness: { least: number; best: number };
}

/** The same tokenizer in both, a file each: the words' numbers, and how they are padded. */
const TOKENIZER: ModelFile[] = [
  {
    path: "tokenizer.json",
    bytes: 34_363_039,
    sha256: "cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322",
  },
  {
    path: "tokenizer_config.json",
    bytes: 47_240,
    sha256: "7c3a247599e741bceba1a3fe0285aea88d1044dc1fad2caa1e48cdd9fd25f630",
  },
];

export const MODELS: Record<SmartSearchModel, ModelSpec> = {
  base: {
    id: "siglip2-base-patch16-224",
    repository: "onnx-community/siglip2-base-patch16-224-ONNX",
    revision: "dedd1e35000301332db9d8d769b3c0f9d5af72ad",
    files: [
      {
        path: "onnx/vision_model.onnx",
        bytes: 371_807_752,
        sha256: "c0573e3f4140c3a7c4e9cc5912bd6b26a033b46a6a8e8af26cbea262b163bcad",
      },
      {
        path: "onnx/text_model_fp16.onnx",
        bytes: 564_862_230,
        sha256: "711da56ada0a4aa11c7dd3320df741081a3cae4f0ae1b5e5c6d5b294738d0eb0",
      },
      ...TOKENIZER,
    ],
    pictures: "onnx/vision_model.onnx",
    text: "onnx/text_model_fp16.onnx",
    side: 224,
    dimensions: 768,
    closeness: { least: 0.1, best: 0.16 },
  },
  large: {
    id: "siglip2-so400m-patch16-256",
    repository: "onnx-community/siglip2-so400m-patch16-256-ONNX",
    revision: "7881d8f282cbd7cdeac1aca6bed493a36d58e713",
    files: [
      {
        path: "onnx/vision_model.onnx",
        bytes: 1_712_134_973,
        sha256: "2415065fbb48adfbc675ce65d8ed8eec057a8317fcdb2144032e84f645e59709",
      },
      {
        path: "onnx/text_model.onnx",
        bytes: 599_026,
        sha256: "1be6a35f94aa0d1aa15024569ccb7637c7157809624922e50e22d746d43745a5",
      },
      // Its weights, in a file of their own that is read as it is needed: 1.9 GB held, not 3.3.
      {
        path: "onnx/text_model.onnx_data",
        bytes: 2_831_131_584,
        sha256: "63d8d7143941701e6582bcbdb2385bcad49e825c58aafa0e28dcf828c6121e53",
      },
      ...TOKENIZER,
    ],
    pictures: "onnx/vision_model.onnx",
    text: "onnx/text_model.onnx",
    side: 256,
    dimensions: 1152,
    closeness: { least: 0.1, best: 0.16 },
  },
};
