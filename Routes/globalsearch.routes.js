const express = require("express");
const controllers = require("../Controllers/globalsearch.controllers");
const router = express.Router();

router.post("/count", controllers.count);
router.post("/", controllers.search);

module.exports = router;
