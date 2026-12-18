import { describe, expect, it } from "vitest";
import { digestOf, pinnedAnswers, pinnedLeagues, type PinnedLeague } from "./magicLeagues";

/*
 * Every answer the exact search gave before it was made quick (`magicQuick.ts`), for 288 random
 * leagues (`pinnedLeagues`): each team's magic number and elimination number, word for word, and
 * the needed results where few enough games are left. Recorded from the search as it stood, which
 * took 11 s over the first tier, 146 s over the second and 104 s over the third (in Node, on a
 * busy machine); the quick one takes under five seconds over all three, and has to give the same
 * answers to the letter.
 *
 * A league is held as a digest of its answers, in the order `pinnedLeagues` lists them. A league
 * that moves is named by its seed: `pinnedAnswers` gives its answers in full, and the plain search
 * (`plainCutoff`) is there to set them against.
 */
const PINNED: Record<PinnedLeague["tier"], string[]> = {
  A: [
    "ab3e249084b873ca 54363cbb64d2848e 13d56e855fdbc9d5 9143dca423f9dd28 a26049c547aaeec8",
    "3a83ec78526f93c3 aeb7070af779bf87 b8f6fb2b140ef429 703e17cf86835a36 ec15614dd3f00f4a",
    "3d217ed43c2667e9 8cee86699a0d4091 fdf3e73f997c7c36 254f73e7bfbed52c f06ee2c3bf790237",
    "b63ef15335181cbb b37f477922646a8d ed0d03f50e8d8ceb 5b056849f7783449 4e2b43f8289c0cea",
    "1bf3638e5f7ccec4 845f8fc5a6d85ff0 f6d39fe41ce6968d 3cea3d3f3ba96450 e0f7c269a433bd6f",
    "cccd309eb050feb6 96307d827ec3b202 792402f94a5dc4cb 73aea300225217ac 56869736c4bf3724",
    "cf434cca871ae155 b145293ba3ca5bf9 29703beeb3727189 5ea2ef0279879d1e f159501e5f891887",
    "93860768f06d22e3 d5f17f4a711925fb 22ed1b6d5db70d3b 5836652a6d576937 1954868f2800db7d",
    "f6e8a22b4104d493 be5d89cf80434df5 2b67b2025ba204d6 c42c94f3b43b0b2f 01104bec7ff1a676",
    "81203bd5ba68313d 2a7d41c5c586be96 9bd5f36780cbc041 6febd0bee4446933 bfe5d2b794ff412d",
    "1c42dfd7c7a5b48f 33e75c0dc3f2bed6 74df55855a0dcd52 950ba932b375b4e9 d56a3ce6a5c418b9",
    "9a7f16e85bca4302 74dcb00534948000 4cf3b2d07b61ac06 135df2914057a32f 075c148744d82b94",
    "f531dbaa79869291 3028fea072cb5ce7 26aa366fcbc837d5 a03abda309721f48 5a953a226fec1be2",
    "614c072461310af2 85cc5ecc7bc5bc83 3dec80a5222af89e d6fa0fbb68563099 c7fa74959a6752bf",
    "40767d0225612d0c c61453cdc65cb7b1 0e85e301b6a03188 b261472344359e42 45c95e606374be27",
    "36b3c7fb473d155c 64856cae60a21130 84e14ef289202d1d 8959870832f4280b 7c2357384869ea95",
    "2bea1d3515d66858 f2880a15405c98dc dae3c17840f7fcad e301518f3f22fb71 348bcd68cbde2af5",
    "9f4d1d5814caa816 285fe448a89dff47 757e35addf351315 b7ae77edcc0d0cec 6cd572130a011508",
    "17a1dbe1047f23cd eef65fb8dc96626a e8ca7f065aca7300 66804c73310c873e 2eb8c6b183929d37",
    "50cace13222fceac e9507c141c57eead 03f085fafa97c339 1eed82ba79f79592 03b92fdd15df3785",
    "47e939423c65983b 6d1b94647b6b482d 3597d034bb04d052 69908dd76958aa38 c76f9d6e50f615b9",
    "1c03cb8b148f9728 744c3c69410ec28c 1f37ac3052a333d2 04bd76981062aec3 72eb59cb76035061",
    "baa615d72bc95d4d 65d034ae933f304e fa77b254ddc46b4c 7a99efd4c7fb9aca dbdb17d8d097950b",
    "78a3be4f65260d67 5dc2ab9263008bf4 eebccf4d40b16af7 9e6ed880753c78de c7a6d01f7e95e12f",
    "30df994c4f5bc0d8 617ffacb7c294760 8d4ef86ce0e256db 065e2525d7ccce77 c1ae13e1941beb03",
    "bcf89e7086b508e0 9be48d927ec2a2fd 068c3107c39ea615 7b5762f42462b82a 5aafe9e21ce2623e",
    "8766318d24e9c00a 6734206658ff6cef e62020fba64b3556 4dd3b72a72bb450d 6e054064a21b7279",
    "1d4867e726d79d64 7976943c71a1ffd8 5417905119ca5b90 04713629848a7ab9 c3e418d107a430ba",
    "7100000e8966ebaa ab2e022b2865c3bc b1a6baecd9a76000 e71adb9d79c9c702 f299e993e9142309",
    "49534b038a6513ca fd1739eb8b4a3b9c d6b8b88fb92422de 6c24434950bb11f5 be8384c67aa6081b",
    "2bd29f995fae7aa6 638beee67c8ef7a9 caf90bf8bbe82e1e af5a925a22413116 543749f91aa9eef3",
    "61c403f95166dde0 af8403f17be0e108 db68d5b895f50f45 a53005ddd8fc8ee0 cc66954dbe83912d",
    "42f5e3dd45f41256 add17945ca6c718f a65287584d46bf74 b47d77203f955f66 175fe95bedf4fa9b",
    "5352a79da527ab8e 49404922fa29b606 35f4e7950599f1df 777593c8b69837a7 c43e0e8e90df7389",
    "099e7dd9327eba11 c837ee36048e8aee 48535c176f7ed656 e38ce2d6db03a044 5fc1163162c17284",
    "29c64aed47d5c583 21138e52fbb8258c 8548d31b48780075 286e5147d0ecb8c1 23df3fe372010b73",
    "0d0dcc8e0bcdbe17 b8ebec969c9ab546 c618efb6f2ea8ae3 ac3c7a6dc5f9dd99 f253efba9918d919",
    "0ab7f4695fdcc026 f8f64f3930a94891 17e39a5ea69e7a26 c90dc9535047c04f 191324380c6b8874",
    "9e268fa086848b24 cb063e302bed54e5 55a8884c79cbd93b 46a3e2d90bd21731 e58ce23d8ff18110",
    "9a0f33125a21c59f e96d176a67762ffa 073230d8bd77c08a 6a8a9b16b6c9d758 a5cdedd75a5582c8",
    "c4892be15f1c0ece c5e3e7840a09df26 aa414ad365b49692 4df7b56c83f2f4ca 07c720918ba60b05",
    "ebcf0b6a9b0251c6 bb1420c2f23f773b 66ebf1efae5a7f40 006700ea266fb7bd 9d66a26f2a6e0302",
    "49c4863e37086ffa 52ca2d043061bec1 073366f207a11419 dabcac41d6ee9569 d958071dbc4cd2d5",
    "d393c5545e5d20e6 f4334a9cffdac1d7 8df281603ed51895 aa293bb15a637ff8 58c80bc1c7112893",
    "f13e0006b86844a0 1bafbe4d0b9b9eba bae5c2dcbd7fc052 27037827fab92fe3 81848d287ff0962f",
    "f7feecb54dbe7ee5 6dedd561141c3410 42f806f3a7680938 8e340548fe57633a b2215eb1fe1dad47",
    "c4fc2168a04e7f7e 558bc5b8124277e6 5242b4a3a568e21d 5f1a80d551569f1b d800abfbef9b42ae",
    "23bb70d7f7fd91f1 98853052c86d8fc3 79e136d0e94fedce 95e97c22a3416c10 2684ae61415c7640",
  ],
  B: [
    "68db0c2496876242 351f4bd9ce03d84a b221bd4f7f15550a d26d72b5aa3f69bc 8b7dbbb2318f0865",
    "5f4df9c318caf62b 8512a07920725015 77db2c6d4cae0c6d 52a07ce85cbf0e5c ea907ebb4d45a14b",
    "ccd7c3bce680266d 7afc9117341bba98 b5c28d777b5e7bcf 59edac3ae3a58726 860a738a4d95ffb5",
    "c471fc0f46b5060e a1382f34ff080cb9 77d6bdece1996429 e3384915e341684a eb8957ce44b2796f",
    "e582d4c56e0a13a7 ea0482bdd4eef262 945fa69c3c4fa774 93a9c23b0b62d6b2 205278008b43ec2e",
    "9c5da1edb841fc19 386775f4f1af08f5 8610ba8a3c7bbfa9 6105641b4bdc4eea 298c801beaf8bf82",
    "a2bfdcd64ab4f0c5 85014803cfe5a4c1 e2ff57d833d6ac3f d0d351352a2bc893 67a7ebf5f42c757a",
    "f4fa6573d26320bf",
  ],
  C: [
    "b497913390ee8422 4ab2eaef6f5a5592 927e6d9721dea0c1 465dbb2fa4bafaed e04920cbc555316f",
    "4d19a510e728c68c 5b7380d61a41a1b6 2ed4e528c078b8d1 a08707735d036ae4 0d2a390203e9d200",
    "9b6c8ffbb19422b5 785d0389d03a994b",
  ],
};

describe("the exact search's answers, as they were before it was made quick", () => {
  (["A", "B", "C"] as const).forEach((tier) => {
    it(
      `are unchanged for the leagues of tier ${tier}`,
      () => {
        const expected = PINNED[tier].join(" ").split(" ");
        const leagues = pinnedLeagues().filter((pinned) => pinned.tier === tier);
        expect(leagues.length).toBe(expected.length);
        const moved = leagues.flatMap((pinned, at) =>
          digestOf(pinnedAnswers(pinned).lines) === expected[at] ? [] : [pinned.seed]
        );
        expect(moved).toEqual([]);
      },
      // The third tier alone took the old search 105 s: a search that slow again fails here.
      30_000
    );
  });
});
