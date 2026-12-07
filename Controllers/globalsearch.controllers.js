const {createGlobalSearchEngine} = require("../Components/elasticsearch");
const {createGlobalSearchService} = require("../Services/globalsearch.service");

const createControllers = ({service}) => {
  const handle = (operation) => async (req, res) => {
    try {
      return res.json({status: "success", data: await service[operation](req.body)});
    } catch (error) {
      const codes = ["INVALID_SEARCH_REQUEST", "SEARCH_PAGE_OUT_OF_RANGE", "INCOMPLETE_SEARCH"];
      const known = codes.includes(error.code);
      return res.status(known ? error.status : 503).json({status: "error",
        code: known ? error.code : "GLOBAL_SEARCH_UNAVAILABLE",
        message: known ? error.message : "Global search is temporarily unavailable."});
    }
  };
  return {search: handle("search"), count: handle("count")};
};

module.exports = {
  ...createControllers({service: createGlobalSearchService({engine: createGlobalSearchEngine()})}),
  createControllers
};
