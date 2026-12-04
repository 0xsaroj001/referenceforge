"""Initialize the pinned Telegraph trainer from an original QA PEFT checkpoint."""

import argparse
from hashlib import file_digest
import json
from pathlib import Path
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--initial-checkpoint", required=True, type=Path)
    parser.add_argument("--initial-sha256", required=True)
    args, trainer_args = parser.parse_known_args()
    checkpoint = args.initial_checkpoint
    weights = checkpoint / "adapter_model.safetensors"
    with weights.open("rb") as file:
        if file_digest(file, "sha256").hexdigest() != args.initial_sha256.lower():
            raise ValueError("Warm-start tensor file changed")
    config = json.loads((checkpoint / "adapter_config.json").read_bytes())
    if (config["task_type"], set(config["target_modules"]), set(config["modules_to_save"])) != (
        "SEQ_CLS", {"Wqkv", "Wo", "Wi"}, {"score", "classifier"}
    ):
        raise ValueError("Warm-start checkpoint is not compatible with the QA target modules")

    # The launcher verifies the kit checkout and enters it before invoking this wrapper.
    sys.path.insert(0, str(Path.cwd()))
    from float_runtime import train_adapter
    from peft import get_peft_model_state_dict, set_peft_model_state_dict
    from safetensors.torch import load_file
    import torch

    fresh_model = train_adapter.build_model

    def initialized_model(base, hyperparameters):
        if (config["r"], config["lora_alpha"]) != (hyperparameters.lora_rank, hyperparameters.lora_alpha):
            raise ValueError("Warm-start rank and alpha must match the run")
        model, tokenizer = fresh_model(base, hyperparameters)
        initial = load_file(str(weights), device="cpu")
        expected = get_peft_model_state_dict(model)
        if initial.keys() != expected.keys() or any(
            value.shape != expected[name].shape or not torch.isfinite(value).all()
            for name, value in initial.items()
        ):
            raise ValueError("Warm-start tensor shapes or keys differ from the initialized model")
        result = set_peft_model_state_dict(model, initial)
        if result.unexpected_keys:
            raise ValueError("Unexpected warm-start tensor keys")
        loaded = get_peft_model_state_dict(model)
        if not all(torch.equal(loaded[key].cpu(), value.to(loaded[key].dtype)) for key, value in initial.items()):
            raise ValueError("Warm-start tensors did not load exactly at the model's parameter precision")
        return model, tokenizer

    train_adapter.build_model = initialized_model
    return train_adapter.main(trainer_args)


if __name__ == "__main__":
    sys.exit(main())
