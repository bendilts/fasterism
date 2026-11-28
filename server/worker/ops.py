"""Every operation of the worker: importing a module registers what it defines (context.operation)."""

import importlib

for module in (
    "ops_picture",
    "ops_siril",
    "ops_preprocess",
    "ops_export",
    "ops_tools",
    "ops_background",
    "ops_survey",
    "ops_linearfit",
    "ops_colorize",
    "ops_flatten",
    "ops_stars",
    "ops_skymatch",
    "ops_subframes",
    "ops_external",
    "ops_realpreview",
    "ops_cache",
):
    try:
        importlib.import_module(module)
    except ModuleNotFoundError as error:
        if error.name != module:
            raise
